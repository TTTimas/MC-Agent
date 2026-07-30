FROM python:3.11.2-slim-bullseye@sha256:2f749ef90f54fd4b3c77cde78eec23ab5b8199d9ac84e4ced6ae523ef223ef7b AS runtime-base
FROM ghcr.io/astral-sh/uv:0.11.32@sha256:df4cae8f3a96d175e2e5f992e597550000edbe78fdc2594d5cd8de1a217f504c AS uv
FROM runtime-base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
WORKDIR /app
RUN groupadd --gid 10001 mcagent && useradd --uid 10001 --gid 10001 --no-create-home mcagent
COPY --from=uv /uv /usr/local/bin/uv
COPY services/agent-core/requirements.lock /app/requirements.lock
RUN uv pip install --system --no-cache --require-hashes --requirement /app/requirements.lock
COPY --chown=10001:10001 services/agent-core/src /app/src
USER 10001:10001
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "agent_core.main:app", "--app-dir", "/app/src", "--host", "0.0.0.0", "--port", "8000"]
