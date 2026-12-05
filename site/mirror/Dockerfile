# Build context: site/dist plus nginx.conf rendered from nginx.conf.template (see ../deploy-mirror.sh).
FROM nginxinc/nginx-unprivileged:1.29-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY dist /usr/share/nginx/html
EXPOSE 5000
