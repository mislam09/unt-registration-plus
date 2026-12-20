# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS web
WORKDIR /src
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY tsconfig.json vite.config.ts playwright.config.ts ./
COPY frontend frontend
COPY shared shared
COPY extension extension
COPY e2e e2e
RUN npm run build

FROM eclipse-temurin:21-jdk-jammy AS backend
RUN apt-get update -qq && apt-get install -y --no-install-recommends unzip && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY backend/.mvn .mvn
COPY backend/mvnw backend/pom.xml ./
COPY backend/src/main src/main
COPY --from=web /src/dist/web src/main/resources/static
RUN --mount=type=cache,target=/root/.m2 ./mvnw -B -ntp -DskipTests package

FROM eclipse-temurin:21-jre-jammy AS app
WORKDIR /app
COPY --from=backend /src/target/planner-*.jar planner.jar
# deploy.sh runs "planner.jar migrate" only in images that declare the command.
LABEL dev.untplanner.migrate-command="1"
ENV BIND_ADDRESS=0.0.0.0
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=4s --start-period=20s --retries=5 CMD curl -fsS http://127.0.0.1:8080/api/v1/health || exit 1
ENTRYPOINT ["java","-XX:MaxRAMPercentage=70","-jar","/app/planner.jar"]
