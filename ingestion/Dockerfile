FROM python:3.13-slim@sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f
WORKDIR /app
COPY ingestion/requirements-runtime.txt .
RUN python -m pip install --no-cache-dir --disable-pip-version-check --require-hashes -r requirements-runtime.txt
COPY ingestion/planner_etl planner_etl
COPY ingestion/catalogs catalogs
USER 10001:10001
ENV PYTHONDONTWRITEBYTECODE=1
ENTRYPOINT ["python","-m","planner_etl"]
