FROM node:22.17.0-bookworm-slim AS build
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm exec turbo run build --filter=@who-ruined/web...

FROM nginx:1.30.8-alpine
RUN sed -i '1iload_module modules/ngx_http_js_module.so;' /etc/nginx/nginx.conf
COPY infra/docker/share.js /etc/nginx/share.js
COPY infra/docker/web.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist/ /usr/share/nginx/html/
RUN nginx -t
