FROM nvidia/cuda:12.4.1-cudnn-runtime-ubuntu22.04
RUN apt-get update && apt-get install -y --no-install-recommends python3.11 python3.11-venv && rm -rf /var/lib/apt/lists/* && python3.11 -m venv /opt/venv
ENV PATH=/opt/venv/bin:$PATH
WORKDIR /app
COPY requirements.txt requirements.lock requirements-indic.txt ./
# The lock holds versions that belong together. The second engine is added only when it is chosen (PROCESSOR_ENGINE).
ARG ENGINE=whisper
RUN pip install --no-cache-dir -r requirements.lock && if [ "$ENGINE" = indic_conformer ]; then pip install --no-cache-dir -r requirements-indic.txt; fi
COPY processor.py engines.py production.py ./
# Model weights download to this cache on first start; mount a private volume to keep them.
ENV HF_HOME=/models
RUN mkdir -p /models && chown 65532:65532 /models
USER 65532:65532
# Private network only: the recorder worker is the only client.
CMD ["python", "-m", "uvicorn", "production:app", "--factory", "--host", "0.0.0.0", "--port", "8443", "--no-access-log", "--limit-concurrency", "8", "--timeout-keep-alive", "5"]
