import asyncio
import base64
import hashlib
import json
from unittest.mock import Mock

import httpx
import pytest
from botocore.exceptions import ClientError

from adapters import BedrockAnalyzer, EdgeBoundary, OllamaAnalyzer, S3Objects, PrivateGPU, loose_schema, private_endpoint
from recorder import Fault


def test_edge_secret_payload_and_safe_errors():
    def handle(request):
        assert request.headers['x-recorder-secret']=='test-only-secret'
        assert json.loads(request.content)=={'action':'health','payload':{}}
        return httpx.Response(200,json={'ready':True})
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            edge=EdgeBoundary('https://project.supabase.co/functions/v1/recorder-ingest','test-only-secret',client)
            assert await edge.call('health',{})=={'ready':True}
    asyncio.run(run())
    with pytest.raises(ValueError): EdgeBoundary('http://unsafe','test')


def test_s3_encryption_conditional_put_and_scoped_read():
    client=Mock()
    objects=S3Objects('private-test','arn:aws:kms:region:account:key/test',client)
    data=b'\x00\x00';digest=hashlib.sha256(data).hexdigest()
    asyncio.run(objects.put('recordings/synthetic/0.pcm',data,digest))
    kwargs=client.put_object.call_args.kwargs
    assert kwargs['ServerSideEncryption']=='aws:kms'
    assert kwargs['IfNoneMatch']=='*'
    assert kwargs['ChecksumSHA256']==base64.b64encode(bytes.fromhex(digest)).decode()
    client.put_object.side_effect=ClientError({'Error':{'Code':'PreconditionFailed'}},'PutObject')
    client.head_object.return_value={'ContentLength':2,'Metadata':{'sha256':digest}}
    asyncio.run(objects.put('recordings/synthetic/0.pcm',data,digest))
    client.head_object.return_value={'ContentLength':2,'Metadata':{'sha256':'0'*64}}
    with pytest.raises(Fault): asyncio.run(objects.put('recordings/synthetic/0.pcm',data,digest))
    with pytest.raises(Fault): asyncio.run(objects.signed_read('../escape'))


def test_gpu_is_private_explicitly_configured_and_bounded():
    with pytest.raises(ValueError): PrivateGPU('https://public.example','secret',('gpu.internal',))
    with pytest.raises(ValueError): PrivateGPU('http://gpu.internal','secret',('gpu.internal',))
    async def run():
        def handle(request):
            assert request.headers['Authorization']=='Bearer synthetic'
            assert json.loads(request.content)['format']=={'encoding':'pcm_s16le','sample_rate':16000,'channels':1}
            return httpx.Response(200,json={'segments':[{'sequence':0,'text':'synthetic','started_ms':0,'ended_ms':10}],'provider':'faster-whisper','model':'large-v3','diarization_provider':None,'extra':'x'})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            gpu=PrivateGPU('https://gpu.internal/v1/transcribe','synthetic',('gpu.internal',),client)
            result=await gpu.transcribe({'id':'job','kind':'final','session':{'id':'session'}},[{'sequence':0,'url':'https://private.invalid'}])
            assert result['segments'][0]['text']=='synthetic'
            assert {k:v for k,v in result.items() if k!='segments'}=={'provider':'faster-whisper','model':'large-v3'}
    asyncio.run(run())


def test_s3_playback_read_is_scoped_and_bounded():
    client=Mock()
    objects=S3Objects('private-test','arn:aws:kms:region:account:key/test',client)
    body=Mock();body.read.return_value=b'\x01\x00'*4
    client.get_object.return_value={'Body':body}
    assert asyncio.run(objects.get('recordings/synthetic/0.pcm',8))==b'\x01\x00'*4
    body.read.assert_called_with(9);body.close.assert_called()
    with pytest.raises(Fault): asyncio.run(objects.get('recordings/synthetic/0.pcm',6))
    with pytest.raises(Fault): asyncio.run(objects.get('other/0.pcm',8))
    client.get_object.side_effect=ClientError({'Error':{'Code':'AccessDenied'}},'GetObject')
    with pytest.raises(Fault): asyncio.run(objects.get('recordings/synthetic/0.pcm',8))


def test_plain_http_only_inside_one_machine():
    assert private_endpoint('http://processor:8443/v1/transcribe', ('processor',))
    assert private_endpoint('http://127.0.0.1:11434', ('127.0.0.1',))
    for url, hosts in (('http://processor:8443', ('other',)), ('http://gpu.internal', ('gpu.internal',)), ('http://10.0.0.4', ('10.0.0.4',)),
                       ('https://public.example', ()), ('http://user:pass@processor', ('processor',))):
        with pytest.raises(ValueError): private_endpoint(url, hosts)


def test_erasing_is_scoped_batched_and_confirmed():
    client=Mock(); client.delete_objects.return_value={}
    objects=S3Objects('private-test','arn:aws:kms:region:account:key/test',client)
    asyncio.run(objects.delete([f'recordings/synthetic/{n}.pcm' for n in range(1001)]))
    assert [len(call.kwargs['Delete']['Objects']) for call in client.delete_objects.call_args_list]==[1000,1]
    client.delete_objects.reset_mock()
    with pytest.raises(Fault): asyncio.run(objects.delete(['recordings/ok.pcm','../escape']))
    assert not client.delete_objects.called
    client.delete_objects.return_value={'Errors':[{'Key':'recordings/a','Code':'AccessDenied'}]}
    with pytest.raises(Fault) as caught: asyncio.run(objects.delete(['recordings/a']))
    assert caught.value.code=='object_not_erased'


def bedrock(result, **options):
    client=Mock()
    if isinstance(result,Exception): client.converse.side_effect=result
    else: client.converse.return_value=result
    return client,BedrockAnalyzer('ap-south-1','in.anthropic.claude-haiku-5-5',client=client,**options)


def test_bedrock_request_and_failures():
    with pytest.raises(ValueError): BedrockAnalyzer('ap-south-1','',client=Mock())
    with pytest.raises(ValueError): BedrockAnalyzer('ap-south-1','m',effort='extreme',client=Mock())
    message=lambda stop,*texts: {'stopReason':stop,'output':{'message':{'content':[{'reasoningContent':{}},*({'text':t} for t in texts)]}}}
    client,analyzer=bedrock(message('end_turn','{"status_hint":','"scored"}'))
    assert asyncio.run(analyzer.complete('system rules','transcript'))=='{"status_hint":"scored"}'
    sent=client.converse.call_args.kwargs
    assert sent['modelId']=='in.anthropic.claude-haiku-5-5' and sent['system']==[{'text':'system rules'}] and 'additionalModelRequestFields' not in sent
    client,analyzer=bedrock(message('end_turn','{}'),effort='low'); asyncio.run(analyzer.complete('s','u'))
    assert client.converse.call_args.kwargs['additionalModelRequestFields']=={'output_config':{'effort':'low'}}
    denied=ClientError({'Error':{'Code':'AccessDeniedException','Message':'transcript words'}},'Converse')
    for result,code in ((message('max_tokens','{'),'analyzer_truncated'),(message('content_filtered','x'),'analyzer_refused'),(message('end_turn','  '),'analyzer_unavailable'),
                        (denied,'analyzer_access_denied'),(TimeoutError('transcript words'),'analyzer_unavailable')):
        with pytest.raises(Fault) as caught: asyncio.run(bedrock(result)[1].complete('s','u'))
        assert caught.value.code==code and 'transcript' not in str(caught.value)


def test_ollama_request_and_failures():
    seen={}
    def handle(request):
        seen.update(json.loads(request.content)); assert str(request.url)=='http://ollama:11434/api/chat'
        return httpx.Response(200,json={'message':{'content':'{"status_hint":"scored"}'},'done_reason':'stop'})
    async def run(handler, **options):
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await OllamaAnalyzer('http://ollama:11434',('ollama',),'qwen3:8b',client=client,**options).complete('s','u')
    assert asyncio.run(run(handle,think=False))=='{"status_hint":"scored"}'
    assert seen['model']=='qwen3:8b' and seen['stream'] is False and seen['think'] is False and seen['options']=={'temperature':0,'num_ctx':32768}
    assert seen['format']['$defs']['AnalysisOutput']['properties']['title']['type']=='string'      # A field called title stays.
    assert 'maxLength' not in json.dumps(seen['format']) and '"format"' not in json.dumps(seen['format'])
    for response,code in ((httpx.Response(404,json={'error':'x'}),'analyzer_model_not_found'),(httpx.Response(200,json={'message':{'content':'{'},'done_reason':'length'}),'analyzer_truncated'),
                          (httpx.Response(200,json={'message':{}}),'analyzer_unavailable')):
        with pytest.raises(Fault) as caught: asyncio.run(run(lambda _request: response))
        assert caught.value.code==code
    with pytest.raises(ValueError): OllamaAnalyzer('http://models.example.com',('models.example.com',),'m')


def test_a_model_is_changed_by_configuration_only(monkeypatch):
    from production import _analyzer, fallback_analyzer
    for name in ('KIND','URL'): monkeypatch.delenv('RECORDER_ANALYZER_FALLBACK_'+name,raising=False)
    assert fallback_analyzer() is None
    monkeypatch.setenv('RECORDER_ANALYZER_KIND','ollama'); monkeypatch.setenv('RECORDER_ANALYZER_URL','http://ollama:11434')
    monkeypatch.setenv('RECORDER_ANALYZER_HOSTS','ollama'); monkeypatch.setenv('RECORDER_ANALYZER_MODEL','qwen3:8b'); monkeypatch.setenv('RECORDER_ANALYZER_THINK','false')
    analyzer=_analyzer('RECORDER_ANALYZER')
    assert (analyzer.provider,analyzer.model,analyzer.think)==('ollama','qwen3:8b',False)
    monkeypatch.setenv('RECORDER_ANALYZER_KIND','bedrock'); monkeypatch.setenv('RECORDER_ANALYZER_REGION','ap-south-1'); monkeypatch.setenv('RECORDER_ANALYZER_MODEL','in.anthropic.claude-sonnet-5-6')
    analyzer=_analyzer('RECORDER_ANALYZER')
    assert (analyzer.provider,analyzer.model)==('amazon-bedrock','in.anthropic.claude-sonnet-5-6')
    monkeypatch.setenv('RECORDER_ANALYZER_KIND','something')
    with pytest.raises(ValueError): _analyzer('RECORDER_ANALYZER')


def test_signed_links_name_the_bucket_region(monkeypatch):
    # The processor only fetches from this exact host, and does not follow redirects from the global one.
    for name,value in (('AWS_ACCESS_KEY_ID','synthetic'),('AWS_SECRET_ACCESS_KEY','synthetic'),('AWS_DEFAULT_REGION','ap-south-1')): monkeypatch.setenv(name,value)
    url=asyncio.run(S3Objects('private-test','arn:aws:kms:region:account:key/test').signed_read('recordings/a.pcm'))
    assert url.startswith('https://private-test.s3.ap-south-1.amazonaws.com/recordings/a.pcm?')


def test_the_cheaper_tier_is_tried_first_and_never_stands_in_the_way():
    def refused(code): return ClientError({'Error':{'Code':code,'Message':'words'}},'Converse')
    def answer(tier=None): return {'stopReason':'end_turn','output':{'message':{'content':[{'text':'{}'}]}},'usage':{'inputTokens':1_000_000,'outputTokens':100_000},**({'serviceTier':{'type':tier}} if tier else {})}
    def made(*results,**options):
        client=Mock(); client.converse.side_effect=list(results)
        return client,BedrockAnalyzer('ap-south-1','openai.gpt-oss-120b-1:0',client=client,**options)
    tiers=lambda client: [call.kwargs.get('serviceTier') for call in client.converse.call_args_list]
    flex={'type':'flex'}
    client,analyzer=made(answer('flex'))
    asyncio.run(analyzer.complete('s','u'))
    assert tiers(client)==[flex] and analyzer.meter.take('review')=={'stage':'review','provider':'amazon-bedrock','model':'openai.gpt-oss-120b-1:0','input_tokens':1_000_000,'output_tokens':100_000,'calls':1,'cost_inr':round((.18+.071)/2*95,4)}
    assert analyzer.meter.take('review') is None
    # Busy or too slow: the same question at the standard price, and the next one tries the cheaper tier again.
    for error in (refused('ThrottlingException'),TimeoutError()):
        client,analyzer=made(error,answer(),answer('flex'))
        asyncio.run(analyzer.complete('s','u')); asyncio.run(analyzer.complete('s','u'))
        assert tiers(client)==[flex,None,flex] and analyzer.meter.take('read')['cost_inr']==round((.18+.071)*1.5*95,4)
    # Not known here: never asked for again. A question that is wrong by itself does not prove that.
    client,analyzer=made(refused('ValidationException'),answer(),answer())
    asyncio.run(analyzer.complete('s','u')); asyncio.run(analyzer.complete('s','u'))
    assert tiers(client)==[flex,None,None]
    client,analyzer=made(refused('ValidationException'),refused('ValidationException'),answer('flex'))
    with pytest.raises(Fault): asyncio.run(analyzer.complete('s','u'))
    asyncio.run(analyzer.complete('s','u')); assert tiers(client)==[flex,None,flex]
    client,analyzer=made(refused('AccessDeniedException'))
    with pytest.raises(Fault): asyncio.run(analyzer.complete('s','u'))
    assert tiers(client)==[flex]
    client,analyzer=made(answer(),tier='default',price=(1,10)); asyncio.run(analyzer.complete('s','u'))
    assert tiers(client)==[None] and analyzer.meter.take('review')['cost_inr']==round(2*95,4)
    assert bedrock(answer())[1].tier=='default', 'other models keep their standard tier unless .env says otherwise'


def test_a_price_that_is_not_known_is_not_guessed(monkeypatch):
    from costs import speech
    _,analyzer=bedrock({'stopReason':'end_turn','output':{'message':{'content':[{'text':'{}'}]}},'usage':{'inputTokens':5,'outputTokens':6}})
    asyncio.run(analyzer.complete('s','u')); assert analyzer.meter.take('review')['cost_inr'] is None
    assert speech('sarvam','saaras:v4',51)==[{'stage':'speech','provider':'sarvam','model':'saaras:v4','seconds':51,'calls':1,'cost_inr':.5015}]
    assert speech('faster-whisper','large-v3',None)==[] and speech('sarvam','saaras:v4',0)==[] and speech('other','x',60)[0]['cost_inr'] is None
    monkeypatch.setenv('RECORDER_SPEECH_PRICE','0.47'); assert speech('sarvam','saaras:v4',60)[0]['cost_inr']==.47
