FROM eclipse-temurin:21-jre-jammy@sha256:d63bd8d9b171999cbed8576f2c76e874dd4856791a358536e5c4d407e77edc13

ARG PAPER_SHA256=3b7e16b9fc70365075ed08618e9686794137769d2538f3071c70a502472112cc
ARG PAPER_URL=https://fill-data.papermc.io/v1/objects/3b7e16b9fc70365075ed08618e9686794137769d2538f3071c70a502472112cc/paper-1.21.4-227.jar

RUN set -eux; \
    apt-get update; \
    apt-get install --yes --no-install-recommends curl socat; \
    mkdir -p /opt/paper /data; \
    curl --fail --location --silent --show-error \
      --header 'User-Agent: mc-agent-m0/0.1 (local-development)' \
      "${PAPER_URL}" --output /opt/paper/paper.jar; \
    echo "${PAPER_SHA256}  /opt/paper/paper.jar" | sha256sum --check; \
    mkdir -p /opt/paper/bootstrap; \
    cd /opt/paper/bootstrap; \
    printf 'eula=false\n' > eula.txt; \
    java -Xms256M -Xmx1G -jar /opt/paper/paper.jar --nogui; \
    test -s cache/mojang_1.21.4.jar; \
    test -s versions/1.21.4/paper-1.21.4.jar; \
    rm -f eula.txt; \
    apt-get purge --yes --auto-remove curl; \
    rm -rf /var/lib/apt/lists/*

RUN groupadd --gid 10001 mcagent && \
    useradd --uid 10001 --gid 10001 --no-create-home mcagent && \
    chown 10001:10001 /data
COPY --chown=10001:10001 infra/paper/entrypoint.sh /opt/paper/entrypoint.sh
COPY --chown=10001:10001 infra/paper/eula.txt infra/paper/server.properties infra/paper/whitelist.json /opt/paper/config/
COPY --chown=10001:10001 infra/paper/fixed-world /opt/paper/fixed-world/
RUN chmod 0555 /opt/paper/entrypoint.sh && \
    chmod -R a-w /opt/paper/fixed-world
USER 10001:10001
WORKDIR /data
EXPOSE 25565
ENTRYPOINT ["/opt/paper/entrypoint.sh"]
