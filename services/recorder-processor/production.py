"""Production entry point. Refuses to start without an explicit token, audio host allowlist and model."""
import os

from processor import Processor, Settings, create_app


def _list(name: str, default: str = '') -> tuple[str, ...]:
    return tuple(value.strip() for value in os.environ.get(name, default).split(',') if value.strip())


def engines():
    """The chosen speech engine, and the diarizer beside it when the engine does not name speakers itself."""
    name = os.environ.get('PROCESSOR_ENGINE', 'whisper')
    if name == 'sarvam':
        from cloud import KEYTERMS, SarvamEngine
        return SarvamEngine(os.environ['PROCESSOR_SARVAM_KEY'], os.environ.get('PROCESSOR_SARVAM_MODEL') or 'saaras:v4',
                            os.environ.get('PROCESSOR_SARVAM_LANGUAGE') or 'unknown', _list('PROCESSOR_KEYTERMS') or KEYTERMS), None
    from engines import IndicConformerEngine, PyannoteDiarizer, WhisperEngine
    device = os.environ.get('PROCESSOR_DEVICE', 'cuda')
    if name == 'whisper':
        engine = WhisperEngine(os.environ['PROCESSOR_WHISPER_MODEL'], device=device, compute_type=os.environ.get('PROCESSOR_COMPUTE_TYPE', 'float16'),
                               languages=_list('PROCESSOR_LANGUAGES', 'hi,en'), translate=os.environ.get('PROCESSOR_TRANSLATE') == 'true',
                               batch_size=int(os.environ.get('PROCESSOR_BATCH_SIZE') or 8))
    elif name == 'indic_conformer':
        engine = IndicConformerEngine(os.environ.get('PROCESSOR_LANGUAGE', 'hi'), device=device, token=os.environ.get('PROCESSOR_HF_TOKEN') or None)
    else:
        raise ValueError('PROCESSOR_ENGINE must be sarvam, whisper or indic_conformer')
    return engine, PyannoteDiarizer(os.environ['PROCESSOR_HF_TOKEN'], device=device) if os.environ.get('PROCESSOR_DIARIZATION') == 'true' else None


def app():
    settings = Settings(token=os.environ['PROCESSOR_TOKEN'], audio_hosts=_list('PROCESSOR_AUDIO_HOSTS'), parallel=int(os.environ.get('PROCESSOR_PARALLEL') or 1))
    return create_app(Processor(settings, *engines()))
