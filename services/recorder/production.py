"""Production entry points. No local/test backend or plaintext mode can be selected here."""
import asyncio
import os
from adapters import EdgeBoundary,LiveLine,S3Objects,PrivateGPU,PrivateAnalyzer,BedrockAnalyzer,OllamaAnalyzer
from analysis import AnalysisWorker
from hearing import BothEar,SarvamEar,SonioxEar,TERMS
from live import Desk,create_live
from readable import Reader
from recorder import Settings,create_app
from worker import Worker


def dependencies():
    edge=EdgeBoundary(os.environ['RECORDER_EDGE_URL'],os.environ['RECORDER_BACKEND_SECRET'])
    objects=S3Objects(os.environ['RECORDER_BUCKET'],os.environ['RECORDER_KMS_KEY_ARN'])
    return edge,objects


def app():
    origins=tuple(v.strip() for v in os.environ['RECORDER_ORIGINS'].split(',') if v.strip())
    if not origins or any(not v.startswith('https://') for v in origins):
        raise ValueError('Exact HTTPS web origins required')
    follow=LiveLine(os.environ['RECORDER_LIVE_URL'],os.environ['RECORDER_GPU_TOKEN']) if live_engine()!='off' else None
    return create_app(Settings(origins=origins),*dependencies(),follow)


def live_engine() -> str:
    engine=os.environ.get('RECORDER_LIVE_ENGINE') or 'off'
    if engine not in ('off','sarvam','soniox','both'):
        raise ValueError('RECORDER_LIVE_ENGINE must be both, sarvam, soniox or off')
    return engine


def ear(say):
    """The service that hears running conversations."""
    terms=tuple(t.strip() for t in os.environ.get('PROCESSOR_KEYTERMS','').split(',') if t.strip()) or TERMS
    def soniox(say):
        return SonioxEar(os.environ['PROCESSOR_SONIOX_KEY'],say,os.environ.get('RECORDER_SONIOX_HOST') or 'stt-rt.in.soniox.com',os.environ.get('RECORDER_SONIOX_MODEL') or 'stt-rt-v6',
                         tuple(v.strip() for v in (os.environ.get('RECORDER_LIVE_LANGUAGES') or 'en,hi,mr,gu').split(',') if v.strip()),terms)
    def sarvam(say):
        return SarvamEar(os.environ['PROCESSOR_SARVAM_KEY'],say,os.environ.get('PROCESSOR_SARVAM_MODEL') or 'saaras:v4',os.environ.get('PROCESSOR_SARVAM_LANGUAGE') or 'unknown',terms)
    return BothEar(soniox,sarvam,say) if live_engine()=='both' else soniox(say) if live_engine()=='soniox' else sarvam(say)


def live():
    """Text and alerts while a conversation is going on."""
    edge=EdgeBoundary(os.environ['RECORDER_EDGE_URL'],os.environ['RECORDER_BACKEND_SECRET'])
    return create_live(os.environ['RECORDER_GPU_TOKEN'],Desk(edge,ear,_analyzer('RECORDER_WATCHER'),_analyzer('RECORDER_WATCHER','flex')))


async def worker_main():
    # Worker refuses startup until optional private processor is explicitly configured.
    processor=PrivateGPU(os.environ['RECORDER_GPU_URL'],os.environ['RECORDER_GPU_TOKEN'],tuple(os.environ['RECORDER_GPU_HOSTS'].split(',')))
    worker=Worker(*dependencies(),processor,coaching_enabled=os.environ.get('RECORDER_COACHING_ENABLED')=='true',
                  finalize_transcripts=os.environ.get('RECORDER_FINALIZE_TRANSCRIPTS')=='true',
                  live_text=os.environ.get('RECORDER_LIVE_TEXT','true')=='true',
                  reader=Reader(_analyzer('RECORDER_READER')) if os.environ.get('RECORDER_READABLE')=='true' else None)
    await worker.run()


def _hosts(prefix: str) -> tuple[str,...]:
    return tuple(v.strip() for v in os.environ[prefix+'_HOSTS'].split(',') if v.strip())


def _analyzer(prefix: str, tier: str = ''):
    """The model that reads transcripts. Changing it is configuration only: <prefix>_KIND and <prefix>_MODEL."""
    kind=os.environ.get(prefix+'_KIND','gateway')
    if kind=='bedrock':
        read,_,written=os.environ.get(prefix+'_PRICE','').partition(',')
        return BedrockAnalyzer(os.environ[prefix+'_REGION'],os.environ[prefix+'_MODEL'],os.environ.get(prefix+'_EFFORT',''),tier=tier or os.environ.get(prefix+'_TIER',''),
                               price=(float(read),float(written)) if read and written else None)
    if kind=='ollama':
        think={'true':True,'false':False}.get(os.environ.get(prefix+'_THINK',''))
        return OllamaAnalyzer(os.environ[prefix+'_URL'],_hosts(prefix),os.environ[prefix+'_MODEL'],int(os.environ.get(prefix+'_CONTEXT') or 32768),think)
    if kind!='gateway':
        raise ValueError(prefix+'_KIND must be bedrock, ollama or gateway')
    return PrivateAnalyzer(os.environ[prefix+'_URL'],os.environ[prefix+'_TOKEN'],_hosts(prefix),os.environ[prefix+'_PROVIDER'],os.environ[prefix+'_MODEL'])


def fallback_analyzer():
    configured=os.environ.get('RECORDER_ANALYZER_FALLBACK_KIND') or os.environ.get('RECORDER_ANALYZER_FALLBACK_URL')
    return _analyzer('RECORDER_ANALYZER_FALLBACK') if configured else None


async def analysis_main():
    # Separate process. Refuses startup without an explicit primary analyzer; fallback only if fully configured.
    edge=EdgeBoundary(os.environ['RECORDER_EDGE_URL'],os.environ['RECORDER_BACKEND_SECRET'])
    versions=frozenset(v.strip() for v in os.environ.get('RECORDER_ANALYSIS_JOB_VERSIONS','mk-sales-v1').split(',') if v.strip())
    await AnalysisWorker(edge,_analyzer('RECORDER_ANALYZER'),fallback_analyzer(),supported_job_versions=versions,
                         timeout_seconds=float(os.environ.get('RECORDER_ANALYSIS_TIMEOUT_SECONDS') or 900)).run()


if __name__=='__main__':
    import sys
    asyncio.run(analysis_main() if sys.argv[1:]==['analysis'] else worker_main())
