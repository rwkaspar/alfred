# Alfreds Suchgedächtnis: rechnet aus Texten Zahlenreihen (Vektoren), damit Alfred Ähnliches findet. Gebraucht wird es nur, wenn Alfred nicht
# mit Ollama denkt, sondern über einen KI-Dienst: Dann bleibt wenigstens dieser Teil zu Hause. Es ist llama.cpp (MIT) mit dem Modell bge-m3 (MIT).
# Ohne Arbeit belegt es etwa 10 MB. Das Modell (gut 600 MB) holt es sich erst, wenn Alfred zum ersten Mal fragt.
FROM debian:trixie-slim AS holen
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl
ARG TARGETARCH
# Feste Fassung mit Prüfsumme: Es kommt nur das hinein, was geprüft wurde
RUN set -e; F=b13774; \
    case "${TARGETARCH:-$(dpkg --print-architecture)}" in \
      amd64) A=x64;   S=3f7482989272498f94dd3759f2fd598a26a870082182c38808f1c4467baf80da ;; \
      arm64) A=arm64; S=d3c1816d111a9bf634f62e5077af908c2653dabb433d86dce354299fdc172a2e ;; \
      *) echo "Diese Bauart kennt das Paket nicht" >&2; exit 1 ;; \
    esac; \
    curl -fsSL --retry 3 -o /tmp/l.tgz "https://github.com/ggml-org/llama.cpp/releases/download/$F/llama-$F-bin-ubuntu-$A.tar.gz"; \
    echo "$S  /tmp/l.tgz" | sha256sum -c -; \
    mkdir /app /l; tar xzf /tmp/l.tgz -C /l --strip-components=1; \
    cp -a /l/llama-server /l/LICENSE /l/*.so* /app/

FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libgomp1 && rm -rf /var/lib/apt/lists/* \
    && mkdir /daten && chown 1000:1000 /daten
COPY --from=holen /app /app
COPY modelle.ini /modelle.ini
ENV LD_LIBRARY_PATH=/app LLAMA_CACHE=/daten HOME=/daten
USER 1000:1000
EXPOSE 8080
CMD ["/app/llama-server", "--host", "0.0.0.0", "--port", "8080", "--models-preset", "/modelle.ini", "--models-max", "1", "--sleep-idle-seconds", "900"]
