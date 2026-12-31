# 云盒 · 共享数据内容存储网站

一个**多人共享**的文件存储小网站：所有人打开同一个网址，看到的都是同一份文件与文件夹。
支持拖拽上传、文件夹管理、在线预览、下载、重命名、移动、删除，纯前端界面 + 零依赖 Node.js 后端。

## 目录结构

```
数据内容存储网站/
├── server.js          # 零依赖 Node.js 后端（静态托管 + 上传下载 API）
├── package.json       # npm start 入口
├── public/            # 前端静态文件
│   ├── index.html
│   ├── style.css
│   ├── app.js
│   ├── config.js      # 前端配置（后端地址 API_BASE）
│   ├── favicon.svg
│   └── .nojekyll
├── data/              # 运行后自动生成：meta.json + uploads/（上传的文件）
├── .gitignore         # 忽略 data/ 等运行时数据
└── README.md
```

## 本地 / 局域网运行（零依赖）

需要 Node.js 18 及以上版本，**不用 `npm install`**：

```bash
cd 数据内容存储网站
node server.js
```

打开 `http://localhost:3000` 即可使用。

局域网内其他设备访问：`http://你的电脑IP:3000`（例如 `http://192.168.1.10:3000`），
这样同一网络下的人就能看到同一份内容。若打不开，请检查系统防火墙是否放行 3000 端口。

可选环境变量：

- `PORT=8080`：修改端口，默认 `3000`
- `MAX_UPLOAD_MB=500`：单次上传大小上限（MB），默认 `200`

## 为什么需要后端？和 GitHub Pages 的关系

原来的纯前端版本把文件存在**浏览器本地**，别人看不到。
要「所有人共享同一份内容」，必须有一个所有人都能访问的服务器来保存文件——**GitHub Pages 只能托管静态页面，不能存文件**。因此本版本新增了 `server.js` 后端：

- **推荐方式（最简单）**：把整个项目部署到支持 Node.js 的平台（Render、Railway、Zeabur、自己的云服务器等），
  平台运行 `node server.js`，访问平台给你的公网地址即可，前端后端同一个地址，**无需修改配置**。
- **前端仍放 GitHub Pages**：把 `public/` 里的文件发布到 Pages（可把 `public/` 内容放到仓库根，或用 GitHub Pages 的 GitHub Actions 发布），
  然后把后端单独部署到上面任意一个平台，并修改 `public/config.js`：

  ```js
  window.APP_CONFIG = {
    API_BASE: 'https://你的后端地址'   // 末尾不要加斜杠
  };
  ```

  这样页面在 GitHub Pages，文件实际存在你的后端服务器上。

**⚠️ 数据持久化提醒**：免费平台的实例磁盘通常是临时的，重新部署、重启或休眠唤醒后上传的文件可能丢失。
正式使用请选择带**持久化磁盘/卷**的方案（如平台提供的 Volume/持久磁盘，或自己的云服务器）。数据都在项目的 `data/` 目录中，备份该目录即可。

## 功能一览

- **共享内容**：所有访问者看到同一棵树；前端每 8 秒自动轮询刷新，也可手动点「刷新」
- **文件夹**：新建、重命名、进入、删除（递归删除子文件夹与文件）
- **上传**：拖拽或点选，可多选；上传到当前所在文件夹；同名自动加 `(1)`、`(2)`
- **搜索**：按名称搜索全部文件与文件夹，结果中显示所在路径
- **预览**：图片、视频、音频、PDF、文本与代码
- **下载 / 重命名 / 移动 / 删除**
- **响应式界面**：手机、平板、电脑自适应

## 接口说明（后端）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/tree` | 获取全部文件夹与文件元数据 |
| POST | `/api/folders` | 新建文件夹 `{ name, parentId }` |
| PATCH | `/api/folders/:id` | 重命名文件夹 `{ name }` |
| DELETE | `/api/folders/:id` | 递归删除文件夹 |
| POST | `/api/files?folderId=xx` | 上传文件（multipart，字段名 `file`） |
| PATCH | `/api/files/:id` | 重命名 `{ name }` 或移动 `{ folderId }` |
| DELETE | `/api/files/:id` | 删除文件 |
| GET | `/api/files/:id/raw` | 在线预览原始内容 |
| GET | `/api/files/:id/download` | 以下载方式返回文件 |

## 常见问题

**上传失败怎么办？**
超过 `MAX_UPLOAD_MB` 限制会提示文件过大；也可检查服务器磁盘空间与平台的上传限制。

**别人看不到我上传的文件？**
确认大家访问的是同一个后端地址（`API_BASE` 一致），并稍等几秒或点击「刷新」。

**能改标题和文案吗？**
标题文案在 `public/index.html`，颜色主题在 `public/style.css` 顶部的 `:root` 变量。
