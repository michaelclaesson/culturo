FROM node:24-alpine
# Makes small WebP images of the covers. The site works without it.
RUN apk add --no-cache libwebp-tools
WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY lang ./lang
COPY public ./public
RUN mkdir data && chown node:node data
USER node
ENV PORT=3000 HOST=0.0.0.0
EXPOSE 3000
CMD ["node", "server.js"]
