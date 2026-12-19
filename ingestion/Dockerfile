FROM python:3.13-slim
WORKDIR /app
COPY ingestion/requirements-runtime.txt .
RUN python -m pip install --no-cache-dir --disable-pip-version-check -r requirements-runtime.txt
COPY ingestion/planner_etl planner_etl
USER 10001:10001
ENV PYTHONDONTWRITEBYTECODE=1
ENTRYPOINT ["python","-m","planner_etl"]
