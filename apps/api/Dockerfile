FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json tsconfig.json ./
RUN npm install
COPY src ./src
EXPOSE 3001
CMD ["npm", "run", "dev"]
