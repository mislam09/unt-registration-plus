# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS web
WORKDIR /src
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY tsconfig.json vite.config.ts playwright.config.ts ./
COPY frontend frontend
COPY shared shared
COPY extension extension
COPY e2e e2e
# The planner searches saved courses with the words of the API.
COPY backend/src/main/resources/search-words.json backend/src/main/resources/
RUN npm run build

FROM eclipse-temurin:21-jdk-jammy@sha256:22f88be5b263ffcbe2e2d70eeea13478a6010736146194f0bfb7f68d91d5bbf1 AS backend
RUN apt-get update -qq && apt-get install -y --no-install-recommends unzip && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY backend/.mvn .mvn
COPY backend/mvnw backend/pom.xml ./
COPY backend/src/main src/main
COPY site/pages src/main/resources/site
COPY site/public shared/colors.css src/main/resources/static/
COPY docs/images/extension-panel.png docs/images/planner-week.png src/main/resources/static/images/
COPY --from=web /src/node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2 \
  src/main/resources/static/fonts/
# The planner is a page of the website.
COPY --from=web /src/dist/web src/main/resources/static
RUN mv src/main/resources/static/index.html src/main/resources/site/planner.html
RUN --mount=type=cache,target=/root/.m2 ./mvnw -B -ntp -DskipTests package

FROM eclipse-temurin:21-jre-jammy@sha256:c49679030e6d840bd2ec87f6f0fe4bef44f788db4b80128c2b09f71563aa1a7f AS app
WORKDIR /app
COPY --from=backend /src/target/planner-*.jar planner.jar
# deploy.sh runs "planner.jar migrate" only in images that declare the command.
LABEL dev.untplanner.migrate-command="1"
ENV BIND_ADDRESS=0.0.0.0
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=4s --start-period=20s --retries=5 CMD curl -fsS http://127.0.0.1:8080/api/v1/health || exit 1
ENTRYPOINT ["java","-XX:MaxRAMPercentage=70","-jar","/app/planner.jar"]
