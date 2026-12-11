FROM node:22-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       git python3 python3-venv ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN test "$(npm --version)" = "10.9.9"
RUN python3 -c 'import sys; assert sys.version_info[:2] == (3,11)'

RUN node --version && npm --version && python3 --version && git --version
