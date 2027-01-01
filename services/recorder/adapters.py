"""Production adapters: narrow Edge secret, instance-role private S3, optional verified GPU."""
from __future__ import annotations
import asyncio
import base64
import json
import re
from typing import Any
from urllib.parse import urlsplit

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
import httpx

from costs import Meter
from recorder import Fault


def https_endpoint(url: str) -> str:
    parsed=urlsplit(url)
    if parsed.scheme!='https' or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError('HTTPS endpoint without credentials/query required')
    return url


def private_endpoint(url: str, allowed_hosts: tuple[str,...]) -> str:
    """HTTPS to a host on the list. Plain HTTP only inside one machine: loopback, or a container name (no dot, so never public DNS)."""
    parsed=urlsplit(url)
    host=parsed.hostname or ''
    if host not in allowed_hosts:
        raise ValueError('Endpoint host is not on the allowed list')
    if parsed.scheme=='http' and (host in ('localhost','127.0.0.1') or '.' not in host) and not (parsed.username or parsed.password or parsed.query or parsed.fragment):
        return url
    return https_endpoint(url)


async def read_json(response: httpx.Response, maximum: int) -> dict[str, Any]:
    data=bytearray()
    async for part in response.aiter_bytes():
        data.extend(part)
        if len(data)>maximum:
            raise Fault(503,'dependency_response_too_large')
    try:
        value=json.loads(data)
    except (ValueError,UnicodeError):
        raise Fault(503,'invalid_dependency_response') from None
    if not isinstance(value,dict):
        raise Fault(503,'invalid_dependency_response')
    return value


class EdgeBoundary:
    def __init__(self, url: str, secret: str, client: httpx.AsyncClient | None = None):
        self.url=https_endpoint(url)
        if not secret:
            raise ValueError('recorder backend secret required')
        self.secret=secret
        self.client=client or httpx.AsyncClient(timeout=15,follow_redirects=False,limits=httpx.Limits(max_connections=32,max_keepalive_connections=8))

    async def call(self, action: str, payload: dict[str, Any]) -> dict[str, Any]:
        try:
            # The action is repeated in the query so the Edge function can size the body limit before reading it.
            async with self.client.stream('POST',self.url,params={'action':action},headers={'x-recorder-secret':self.secret},json={'action':action,'payload':payload}) as response:
                if response.status_code != 200:
                    # Never reflect upstream body (may contain credentials, SQL, transcript).
                    status=response.status_code if response.status_code in (401,403,409,422,429) else 503
                    raise Fault(status,'boundary_rejected' if status!=503 else 'boundary_unavailable')
                return await read_json(response,8*1024*1024)
        except httpx.HTTPError:
            raise Fault(503,'boundary_unavailable') from None


class S3Objects:
    def __init__(self, bucket: str, kms_key: str, client=None):
        if not bucket or not kms_key:
            raise ValueError('private bucket and KMS key required')
        self.bucket,self.kms_key=bucket,kms_key
        self.client=client or boto3.client('s3',config=Config(connect_timeout=3,read_timeout=10,retries={'max_attempts':2,'mode':'standard'},signature_version='s3v4',
                                                         s3={'addressing_style':'virtual'}))  # Signed links name the bucket's own region: <bucket>.s3.<region>.amazonaws.com.

    def key(self, key: str) -> str:
        if not key.startswith('recordings/') or '..' in key or '\\' in key or len(key)>512:
            raise Fault(403,'object_scope_mismatch')
        return key

    async def put(self, key: str, data: bytes, sha256: str) -> None:
        key=self.key(key)
        try:
            await asyncio.to_thread(self.client.put_object,Bucket=self.bucket,Key=key,Body=data,ContentType='application/octet-stream',ServerSideEncryption='aws:kms',SSEKMSKeyId=self.kms_key,IfNoneMatch='*',ChecksumSHA256=base64.b64encode(bytes.fromhex(sha256)).decode(),Metadata={'sha256':sha256,'encoding':'pcm_s16le','sample-rate':'16000','channels':'1'})
        except ClientError as exc:
            if exc.response.get('Error',{}).get('Code') not in ('PreconditionFailed','412'):
                raise Fault(503,'object_unavailable') from None
            try:
                head=await asyncio.to_thread(self.client.head_object,Bucket=self.bucket,Key=key)
            except Exception:
                raise Fault(503,'object_unavailable') from None
            if head.get('ContentLength') != len(data) or head.get('Metadata',{}).get('sha256') != sha256:
                raise Fault(409,'hash_conflict')
        except Exception:
            raise Fault(503,'object_unavailable') from None

    async def signed_read(self, key: str) -> str:
        # Worker-only access. Browser playback never receives a signed URL (see Ingestion.playback).
        return await asyncio.to_thread(self.client.generate_presigned_url,'get_object',Params={'Bucket':self.bucket,'Key':self.key(key)},ExpiresIn=120)

    async def get(self, key: str, maximum: int) -> bytes:
        # Evidence playback only: Ingestion.playback re-derives the exact canonical key; the read is bounded.
        key=self.key(key)
        def read() -> bytes:
            body=self.client.get_object(Bucket=self.bucket,Key=key)['Body']
            try:
                return body.read(maximum+1)
            finally:
                body.close()
        try:
            data=await asyncio.to_thread(read)
        except Exception:
            raise Fault(503,'object_unavailable') from None
        if len(data)>maximum:
            raise Fault(409,'audio_integrity')
        return data

    async def delete(self, keys: list[str]) -> None:
        scoped=[self.key(key) for key in keys]
        for at in range(0,len(scoped),1000):
            try:
                result=await asyncio.to_thread(self.client.delete_objects,Bucket=self.bucket,Delete={'Objects':[{'Key':key} for key in scoped[at:at+1000]],'Quiet':True})
            except Exception:
                raise Fault(503,'object_unavailable') from None
            if result.get('Errors'):
                raise Fault(503,'object_not_erased')

    async def health(self) -> bool:
        try:
            await asyncio.to_thread(self.client.head_bucket,Bucket=self.bucket)
            return True
        except Exception:
            return False


class PrivateGPU:
    def __init__(self, url: str, token: str, allowed_hosts: tuple[str,...], client: httpx.AsyncClient | None = None):
        self.url=private_endpoint(url,allowed_hosts)
        if not token:
            raise ValueError('Explicit private GPU hostname and credential required')
        self.token=token
        self.client=client or httpx.AsyncClient(timeout=85,follow_redirects=False,limits=httpx.Limits(max_connections=2))

    async def transcribe(self, job: dict[str,Any], manifest: list[dict[str,Any]]) -> dict[str,Any]:
        # Verified private adapter fetches signed objects, resamples/context-trims, and returns per-chunk text.
        # No legacy public endpoint, manager password, identity-by-name, or legacy database access.
        # A finished conversation may take about as long as it lasted (worker.final_deadline cuts it off).
        timeout=httpx.Timeout(10,read=max(900,60+2*len(manifest)+60)) if job['kind']=='final' else 85
        try:
            async with self.client.stream('POST',self.url,timeout=timeout,headers={'Authorization':'Bearer '+self.token},json={'job_id':job['id'],'session_id':job['session']['id'],'kind':job['kind'],'format':{'encoding':'pcm_s16le','sample_rate':16000,'channels':1},'chunks':manifest}) as response:
                if response.status_code!=200:
                    # The speech service names what its provider refused (speech_*); anything else stays general.
                    code=(await read_json(response,4096)).get('error') if response.status_code==503 else None
                    raise Fault(503,code if isinstance(code,str) and re.fullmatch(r'speech_[a-z_]{1,40}',code) else 'processor_unavailable')
                result=await read_json(response,16*1024*1024)
                segments=result.get('segments')
                if not isinstance(segments,list):
                    raise Fault(422,'invalid_processor_response')
                # Keep provider/model/diarization labels: they are stored on the transcript revision.
                return {'segments':segments,**{k:result[k] for k in ('provider','model','diarization_provider') if isinstance(result.get(k),str)},
                        **({'billed_seconds':result['billed_seconds']} if type(result.get('billed_seconds')) in (int,float) else {})}
        except httpx.HTTPError:
            raise Fault(503,'processor_unavailable') from None


class LiveLine:
    """Hands the audio of a running conversation to live.py on the same machine. The phone never waits for it: a piece that
    cannot be handed over is left out, and the finished conversation is then transcribed from the stored audio."""
    def __init__(self, url: str, token: str, client: httpx.AsyncClient | None = None, rest: float = 10):
        self.url=private_endpoint(url,(urlsplit(url).hostname or '',))
        if not token or urlsplit(url).scheme!='http':
            raise ValueError('The live part runs on this machine')
        self.token,self.rest=token,rest
        self.client=client or httpx.AsyncClient(timeout=5,follow_redirects=False)
        self.queue: asyncio.Queue[tuple[dict[str,Any],bytes]]=asyncio.Queue(maxsize=300)
        self.sending: asyncio.Task[None] | None=None

    def piece(self, claims: dict[str,str], sequence: int, data: bytes) -> None:
        self._put({**claims,'sequence':sequence},data)

    def end(self, claims: dict[str,str], last: int) -> None:
        self._put({**claims,'sequence':last,'end':True},b'')

    def _put(self, header: dict[str,Any], data: bytes) -> None:
        if self.sending is None or self.sending.done():
            self.sending=asyncio.create_task(self._send())
        try:
            self.queue.put_nowait((header,data))
        except asyncio.QueueFull:
            pass

    async def _send(self) -> None:
        while True:
            header,data=await self.queue.get()
            try:
                await self.client.post(self.url,headers={'Authorization':'Bearer '+self.token,'x-recording':json.dumps(header)},content=data)
            except httpx.HTTPError:
                while not self.queue.empty():
                    self.queue.get_nowait()
                await asyncio.sleep(self.rest)  # Not running, or just starting.


class PrivateAnalyzer:
    """Verified private analysis endpoint (self-hosted or a vendor behind our own gateway).

    Request {system, user, response_format:'json'}; response {content: '<JSON text>'}.
    The model label is configuration, recorded on every analysis.
    """
    def __init__(self, url: str, token: str, allowed_hosts: tuple[str,...], provider: str, model: str, client: httpx.AsyncClient | None = None):
        self.url=private_endpoint(url,allowed_hosts)
        if not token or not provider or not model:
            raise ValueError('Explicit analyzer hostname, credential, provider and model required')
        self.token,self.provider,self.model=token,provider[:80],model[:120]
        self.client=client or httpx.AsyncClient(timeout=120,follow_redirects=False,limits=httpx.Limits(max_connections=2))

    async def complete(self, system: str, user: str) -> str:
        try:
            async with self.client.stream('POST',self.url,headers={'Authorization':'Bearer '+self.token},json={'system':system,'user':user,'response_format':'json','temperature':0}) as response:
                if response.status_code!=200:
                    raise Fault(503,'analyzer_unavailable')
                content=(await read_json(response,2*1024*1024)).get('content')
                if not isinstance(content,str):
                    raise Fault(503,'analyzer_unavailable')
                return content
        except httpx.HTTPError:
            raise Fault(503,'analyzer_unavailable') from None


PATIENT_SECONDS=75


class BedrockAnalyzer:
    """Any chat model in Amazon Bedrock (Claude, or an open model) through the Converse API and the server's own AWS role.

    `model` is a model id or an inference profile. In Mumbai, profiles that start with `in.` keep the request in India.
    `effort` is for models that take it: Claude, and gpt-oss ("low" answers sooner and cheaper). Leave it empty for others.
    `tier`: "flex" is the same model at half the price, a little behind hurried requests. gpt-oss uses it by itself. When it is
    not offered or too slow, the question goes again at the standard price, so it never holds anything up for long.
    """
    provider='amazon-bedrock'

    def __init__(self, region: str, model: str, effort: str = '', timeout_seconds: float = 220, client=None, tier: str = '', price: tuple[float,float] | None = None):
        if not region or not model or tier not in ('','default','flex') or effort not in ('','low','medium','high','xhigh','max'):
            raise ValueError('Bedrock region, model, a valid effort and a valid tier required')
        self.model=model[:120]
        self.extra={'additionalModelRequestFields':{'reasoning_effort':effort} if model.startswith('openai.gpt-oss') else {'output_config':{'effort':effort}}} if effort else {}
        self.tier=tier or ('flex' if model.startswith('openai.gpt-oss') else 'default')
        self.meter=Meter(self.provider,self.model,price)
        def made(seconds: float):
            return client or boto3.client('bedrock-runtime',region_name=region,config=Config(connect_timeout=5,read_timeout=seconds,retries={'max_attempts':1,'mode':'standard'}))
        self.client=made(timeout_seconds)
        self.patient=made(PATIENT_SECONDS) if self.tier=='flex' else self.client

    async def complete(self, system: str, user: str) -> str:
        try:
            return await self._tiers(system,user)
        except Fault as exc:
            if exc.code!='analyzer_request_invalid' or not self.extra:
                raise
        extra,self.extra=self.extra,{}  # This model may not take an effort.
        try:
            return await self._tiers(system,user)
        except Fault:
            self.extra=extra
            raise

    async def _tiers(self, system: str, user: str) -> str:
        unknown=False
        if self.tier=='flex':
            try:
                return await self._ask(self.patient,system,user,{'serviceTier':{'type':'flex'}})
            except Fault as exc:
                if exc.code not in ('analyzer_unavailable','analyzer_rate_limited','analyzer_request_invalid'):
                    raise
                unknown=exc.code=='analyzer_request_invalid'
        answer=await self._ask(self.client,system,user,{})
        if unknown:
            self.tier='default'  # The same question was fine without it: this model or account does not have the cheaper tier.
        return answer

    async def _ask(self, client: Any, system: str, user: str, tier: dict[str, Any]) -> str:
        try:
            result=await asyncio.to_thread(client.converse,modelId=self.model,system=[{'text':system}],messages=[{'role':'user','content':[{'text':user}]}],inferenceConfig={'maxTokens':16000},**self.extra,**tier)
        except ClientError as exc:
            # Never reflect the provider's words: they may echo the transcript.
            code=exc.response.get('Error',{}).get('Code','')
            raise Fault(503,{'ThrottlingException':'analyzer_rate_limited','AccessDeniedException':'analyzer_access_denied','ValidationException':'analyzer_request_invalid','ResourceNotFoundException':'analyzer_model_not_found'}.get(code,'analyzer_unavailable')) from None
        except Exception:
            raise Fault(503,'analyzer_unavailable') from None
        usage=result.get('usage') or {}
        self.meter.add(int(usage.get('inputTokens') or 0),int(usage.get('outputTokens') or 0),(result.get('serviceTier') or tier.get('serviceTier') or {}).get('type') or 'default')
        stop=result.get('stopReason')
        if stop=='max_tokens':
            raise Fault(503,'analyzer_truncated')
        if stop not in ('end_turn','stop_sequence'):
            raise Fault(503,'analyzer_refused')
        text=''.join(block.get('text','') for block in result.get('output',{}).get('message',{}).get('content',[]))
        if not text.strip():
            raise Fault(503,'analyzer_unavailable')
        return text


def loose_schema(schema: Any) -> Any:
    """The JSON shape without lengths and patterns: local servers turn the schema into a grammar and choke on long limits. contracts.py still checks them."""
    if isinstance(schema,dict):
        return {key:loose_schema(value) for key,value in schema.items() if key not in ('minLength','maxLength','pattern','format','title','description')
                or not isinstance(value,(str,int))}
    return [loose_schema(item) for item in schema] if isinstance(schema,list) else schema


class OllamaAnalyzer:
    """An open model on the same machine or private network (https://ollama.com), such as qwen3:8b."""
    provider='ollama'

    def __init__(self, url: str, allowed_hosts: tuple[str,...], model: str, context_tokens: int = 32768, think: bool | None = None, timeout_seconds: float = 900, client: httpx.AsyncClient | None = None):
        self.url=private_endpoint(url,allowed_hosts).rstrip('/')+'/api/chat'
        if not model:
            raise ValueError('Ollama model required')
        self.model,self.context,self.think=model[:120],context_tokens,think
        self.client=client or httpx.AsyncClient(timeout=httpx.Timeout(10,read=timeout_seconds),follow_redirects=False,limits=httpx.Limits(max_connections=2))

    async def complete(self, system: str, user: str) -> str:
        from contracts import ModelResponse
        body={'model':self.model,'stream':False,'format':loose_schema(ModelResponse.model_json_schema()),'options':{'temperature':0,'num_ctx':self.context},
              'messages':[{'role':'system','content':system},{'role':'user','content':user}],**({} if self.think is None else {'think':self.think})}
        try:
            async with self.client.stream('POST',self.url,json=body) as response:
                if response.status_code!=200:
                    raise Fault(503,'analyzer_model_not_found' if response.status_code==404 else 'analyzer_unavailable')
                result=await read_json(response,4*1024*1024)
        except httpx.HTTPError:
            raise Fault(503,'analyzer_unavailable') from None
        if result.get('done_reason')=='length':
            raise Fault(503,'analyzer_truncated')
        content=(result.get('message') or {}).get('content')
        if not isinstance(content,str) or not content.strip():
            raise Fault(503,'analyzer_unavailable')
        return content
