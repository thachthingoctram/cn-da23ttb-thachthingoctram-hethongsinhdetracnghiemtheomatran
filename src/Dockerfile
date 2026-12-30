FROM node:22-alpine

WORKDIR /app

# Cài thư viện trước để tận dụng bộ nhớ đệm khi chỉ sửa mã nguồn
COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

ENV NODE_ENV=production
EXPOSE 3000

CMD ["npm", "start"]
