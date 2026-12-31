/* ============================================================
   云盒 · 数据内容存储  —  主逻辑
   纯前端静态站：文件保存在浏览器的 IndexedDB 中
   ============================================================ */
(() => {
  'use strict';

  /* ---------------- 常量 ---------------- */
  const DB_NAME = 'cloudbox-db';
  const DB_VERSION = 1;
  const STORE = 'files';

  const EXT_KIND = {
    // 图片
    png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image',
    svg: 'image', bmp: 'image', ico: 'image', avif: 'image', tiff: 'image',
    // 视频
    mp4: 'video', webm: 'video', mov: 'video', mkv: 'video', avi: 'video', flv: 'video',
    // 音频
    mp3: 'audio', wav: 'audio', ogg: 'audio', flac: 'audio', m4a: 'audio', aac: 'audio',
    // 文档
    pdf: 'pdf', doc: 'doc', docx: 'doc', txt: 'doc', md: 'doc', rtf: 'doc',
    xls: 'sheet', xlsx: 'sheet', csv: 'sheet',
    ppt: 'slide', pptx: 'slide',
    // 压缩包
    zip: 'archive', rar: 'archive', '7z': 'archive', tar: 'archive', gz: 'archive', bz2: 'archive',
    // 代码
    js: 'code', ts: 'code', jsx: 'code', tsx: 'code', py: 'code', java: 'code',
    c: 'code', cpp: 'code', h: 'code', go: 'code', rs: 'code', sql: 'code',
    html: 'code', css: 'code', json: 'code', xml: 'code', yml: 'code', yaml: 'code', sh: 'code',
  };

  const TEXT_EXT = new Set([
    'txt', 'md', 'json', 'js', 'ts', 'jsx', 'tsx', 'css', 'html', 'htm', 'xml',
    'csv', 'log', 'yml', 'yaml', 'py', 'java', 'c', 'cpp', 'h', 'go', 'rs',
    'sql', 'sh', 'ini', 'conf', 'svg',
  ]);

  const MAX_PREVIEW_BYTES = 3 * 1024 * 1024; // 文本预览上限 3MB

  /* ---------------- 状态 ---------------- */
  const state = {
    files: [],
    query: '',
    sort: 'newest',
    urls: new Map(),      // id -> objectURL
    renameId: null,
    confirmAction: null,
    previewId: null,
    toastTimer: null,
  };

  const $ = (sel) => document.querySelector(sel);

  /* ---------------- 工具函数 ---------------- */
  const uid = () =>
    (window.crypto && crypto.randomUUID)
      ? crypto.randomUUID()
      : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

  const escapeHtml = (str) =>
    String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const formatSize = (bytes) => {
    if (bytes === 0 || bytes == null || isNaN(bytes)) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const val = bytes / Math.pow(1024, i);
    return (i === 0 ? val : val.toFixed(val >= 100 ? 0 : val >= 10 ? 1 : 2)) + ' ' + units[i];
  };

  const formatDate = (ts) => {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const getExt = (name) => {
    const i = String(name).lastIndexOf('.');
    return i > -1 ? String(name).slice(i + 1).toLowerCase() : '';
  };

  const getKind = (file) => {
    const ext = getExt(file.name);
    return EXT_KIND[ext] || 'file';
  };

  const isImage = (file) =>
    getKind(file) === 'image' || (file.type || '').startsWith('image/');
  const isText = (file) =>
    TEXT_EXT.has(getExt(file.name)) || (file.type || '').startsWith('text/');
  const isVideo = (file) =>
    getKind(file) === 'video' || (file.type || '').startsWith('video/');
  const isAudio = (file) =>
    getKind(file) === 'audio' || (file.type || '').startsWith('audio/');

  const iconLabel = (file) => {
    const ext = getExt(file.name);
    if (!ext) return 'FILE';
    return ext.slice(0, 4).toUpperCase();
  };

  const toast = (msg) => {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  };

  /* ---------------- IndexedDB ---------------- */
  let db = null;

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains(STORE)) {
          const store = d.createObjectStore(STORE, { keyPath: 'id' });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function dbGetAll() {
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  function dbPut(record) {
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readwrite').objectStore(STORE).put(record);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  function dbDelete(id) {
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readwrite').objectStore(STORE).delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  function dbClear() {
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readwrite').objectStore(STORE).clear();
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  /* ---------------- 对象 URL 缓存 ---------------- */
  function getUrl(file) {
    if (!state.urls.has(file.id)) {
      state.urls.set(file.id, URL.createObjectURL(file.blob));
    }
    return state.urls.get(file.id);
  }

  function releaseUrl(id) {
    const url = state.urls.get(id);
    if (url) {
      URL.revokeObjectURL(url);
      state.urls.delete(id);
    }
  }

  /* ---------------- 统计 ---------------- */
  async function updateStats() {
    const count = state.files.length;
    const total = state.files.reduce((sum, f) => sum + (f.size || 0), 0);
    $('#statCount').textContent = count;
    $('#statSize').textContent = formatSize(total);
    $('#countBadge').textContent = count;

    try {
      if (navigator.storage && navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        if (est && typeof est.quota === 'number') {
          const remain = Math.max(est.quota - (est.usage || 0), 0);
          $('#statQuota').textContent = formatSize(remain);
        }
      }
    } catch (e) {
      /* 忽略：部分浏览器不支持 storage.estimate */
    }
  }

  /* ---------------- 渲染 ---------------- */
  function getVisibleFiles() {
    const q = state.query.trim().toLowerCase();
    let list = state.files.filter((f) => !q || f.name.toLowerCase().includes(q));

    switch (state.sort) {
      case 'oldest':
        list.sort((a, b) => a.createdAt - b.createdAt);
        break;
      case 'name':
        list.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
        break;
      case 'size':
        list.sort((a, b) => (b.size || 0) - (a.size || 0));
        break;
      case 'newest':
      default:
        list.sort((a, b) => b.createdAt - a.createdAt);
    }
    return list;
  }

  function fileCardHtml(file) {
    const kind = getKind(file);
    const thumb = isImage(file)
      ? `<img src="${getUrl(file)}" alt="${escapeHtml(file.name)}" loading="lazy">`
      : `<div class="file-icon" data-kind="${kind}">${escapeHtml(iconLabel(file))}</div>`;

    return `
      <article class="file-card" data-id="${file.id}">
        <div class="thumb">${thumb}</div>
        <div class="file-meta">
          <div class="file-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</div>
          <div class="file-info">${formatSize(file.size)} · ${formatDate(file.createdAt)}</div>
        </div>
        <div class="file-actions">
          <button class="mini-btn" data-act="preview" type="button">预览</button>
          <button class="mini-btn" data-act="download" type="button">下载</button>
          <button class="mini-btn" data-act="rename" type="button">重命名</button>
          <button class="mini-btn danger" data-act="delete" type="button">删除</button>
        </div>
      </article>`;
  }

  function render() {
    const list = getVisibleFiles();
    const grid = $('#fileGrid');
    const empty = $('#emptyState');

    grid.innerHTML = list.map(fileCardHtml).join('');

    const hasFiles = state.files.length > 0;
    const hasResult = list.length > 0;

    if (!hasResult) {
      empty.hidden = false;
      if (hasFiles) {
        $('#emptyTitle').textContent = '没有匹配的文件';
        $('#emptySub').textContent = `没有找到包含“${state.query.trim()}”的文件，换个关键词试试。`;
      } else {
        $('#emptyTitle').textContent = '还没有文件';
        $('#emptySub').textContent = '上传第一个文件，开启你的云端抽屉吧。';
      }
    } else {
      empty.hidden = true;
    }
  }

  /* ---------------- 上传 ---------------- */
  async function addFiles(fileList) {
    const arr = Array.from(fileList || []);
    if (!arr.length) return;

    const now = Date.now();
    let success = 0;
    let failed = 0;

    for (let i = 0; i < arr.length; i++) {
      const f = arr[i];
      const rec = {
        id: uid(),
        name: f.name || '未命名文件',
        type: f.type || '',
        size: f.size,
        blob: f,
        createdAt: now + i,
      };
      try {
        await dbPut(rec);
        state.files.push(rec);
        success++;
      } catch (e) {
        failed++;
        console.error('保存文件失败:', f.name, e);
      }
    }

    await updateStats();
    render();

    if (success && !failed) {
      toast(`已添加 ${success} 个文件`);
    } else if (success && failed) {
      toast(`成功 ${success} 个，失败 ${failed} 个（可能空间不足）`);
    } else {
      toast('保存失败，浏览器存储空间可能不足');
    }
  }

  /* ---------------- 下载 ---------------- */
  function downloadFile(file) {
    const url = getUrl(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  /* ---------------- 预览 ---------------- */
  function openPreview(file) {
    state.previewId = file.id;
    $('#previewName').textContent = file.name;
    const body = $('#previewBody');
    body.innerHTML = '';
    const url = getUrl(file);

    if (isImage(file)) {
      const img = document.createElement('img');
      img.src = url;
      img.alt = file.name;
      body.appendChild(img);
    } else if (isVideo(file)) {
      const video = document.createElement('video');
      video.src = url;
      video.controls = true;
      video.playsInline = true;
      body.appendChild(video);
    } else if (isAudio(file)) {
      const audio = document.createElement('audio');
      audio.src = url;
      audio.controls = true;
      body.appendChild(audio);
    } else if (getExt(file.name) === 'pdf') {
      const iframe = document.createElement('iframe');
      iframe.src = url;
      iframe.title = file.name;
      body.appendChild(iframe);
    } else if (isText(file)) {
      if ((file.size || 0) > MAX_PREVIEW_BYTES) {
        body.appendChild(makeNoPreview('文本文件较大，已跳过预览，请直接下载查看'));
      } else {
        const pre = document.createElement('pre');
        pre.textContent = '加载中…';
        body.appendChild(pre);
        file.blob.text().then((text) => {
          if (state.previewId !== file.id) return;
          pre.textContent = text.length > 200000 ? text.slice(0, 200000) + '\n\n…（内容过长，已截断）' : text;
        }).catch(() => {
          if (state.previewId !== file.id) return;
          pre.textContent = '读取失败';
        });
      }
    } else {
      body.appendChild(makeNoPreview('该类型暂不支持在线预览，请下载后查看'));
    }

    $('#previewModal').hidden = false;
  }

  function makeNoPreview(text) {
    const wrap = document.createElement('div');
    wrap.className = 'no-preview';
    const icon = document.createElement('div');
    icon.className = 'empty-icon';
    icon.innerHTML = '📄';
    const p = document.createElement('p');
    p.textContent = text;
    p.style.margin = '0';
    wrap.append(icon, p);
    return wrap;
  }

  /* ---------------- 弹窗控制 ---------------- */
  function closeModal(name) {
    const map = {
      preview: '#previewModal',
      rename: '#renameModal',
      confirm: '#confirmModal',
    };
    const el = $(map[name]);
    if (!el) return;
    el.hidden = true;
    if (name === 'preview') {
      state.previewId = null;
      $('#previewBody').innerHTML = '';
    }
    if (name === 'rename') state.renameId = null;
    if (name === 'confirm') state.confirmAction = null;
  }

  function openRename(file) {
    state.renameId = file.id;
    const input = $('#renameInput');
    input.value = file.name;
    $('#renameModal').hidden = false;
    setTimeout(() => {
      input.focus();
      const dot = file.name.lastIndexOf('.');
      input.setSelectionRange(0, dot > 0 ? dot : file.name.length);
    }, 30);
  }

  async function confirmRename() {
    const file = state.files.find((f) => f.id === state.renameId);
    if (!file) { closeModal('rename'); return; }

    const newName = $('#renameInput').value.trim();
    if (!newName) {
      toast('文件名不能为空');
      return;
    }
    if (newName === file.name) {
      closeModal('rename');
      return;
    }
    if (state.files.some((f) => f.id !== file.id && f.name === newName)) {
      toast('已存在同名文件');
      return;
    }

    const oldName = file.name;
    file.name = newName;
    try {
      await dbPut(file);
      toast('已重命名为「' + newName + '」');
    } catch (e) {
      file.name = oldName;
      toast('重命名失败');
    }
    closeModal('rename');
    render();
  }

  function openConfirm(title, text, action) {
    $('#confirmTitle').textContent = title;
    $('#confirmText').textContent = text;
    state.confirmAction = action;
    $('#confirmModal').hidden = false;
  }

  async function runConfirm() {
    const action = state.confirmAction;
    closeModal('confirm');
    if (typeof action === 'function') await action();
  }

  async function deleteOne(file) {
    try {
      await dbDelete(file.id);
    } catch (e) {
      toast('删除失败');
      return;
    }
    releaseUrl(file.id);
    state.files = state.files.filter((f) => f.id !== file.id);
    await updateStats();
    render();
    toast('已删除「' + file.name + '」');
  }

  /* ---------------- 事件绑定 ---------------- */
  function bindEvents() {
    const dropzone = $('#dropzone');
    const fileInput = $('#fileInput');

    // 点击上传
    dropzone.addEventListener('click', (e) => {
      if (e.target.closest('#pickBtn')) return; // 交给链接按钮自己处理
      fileInput.click();
    });
    $('#pickBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      fileInput.click();
    });
    dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput.click();
      }
    });
    fileInput.addEventListener('change', () => {
      addFiles(fileInput.files);
      fileInput.value = '';
    });

    // 拖拽上传
    let dragDepth = 0;
    ['dragenter', 'dragover'].forEach((evt) => {
      dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (evt === 'dragenter') dragDepth++;
        dropzone.classList.add('dragover');
      });
    });
    dropzone.addEventListener('dragleave', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) dropzone.classList.remove('dragover');
    });
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepth = 0;
      dropzone.classList.remove('dragover');
      if (e.dataTransfer && e.dataTransfer.files.length) {
        addFiles(e.dataTransfer.files);
      }
    });

    // 阻止浏览器默认打开拖入的文件
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());

    // 搜索与排序
    $('#search').addEventListener('input', (e) => {
      state.query = e.target.value;
      render();
    });
    $('#sort').addEventListener('change', (e) => {
      state.sort = e.target.value;
      render();
    });

    // 文件卡片操作（事件委托）
    $('#fileGrid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const card = btn.closest('.file-card');
      if (!card) return;
      const file = state.files.find((f) => f.id === card.dataset.id);
      if (!file) return;

      const act = btn.dataset.act;
      if (act === 'preview') openPreview(file);
      else if (act === 'download') downloadFile(file);
      else if (act === 'rename') openRename(file);
      else if (act === 'delete') {
        openConfirm('删除文件', `确定要删除「${file.name}」吗？此操作不可恢复。`, () => deleteOne(file));
      }
    });

    // 清空全部
    $('#clearAll').addEventListener('click', () => {
      if (!state.files.length) {
        toast('当前没有文件');
        return;
      }
      openConfirm('清空全部', `确定要删除全部 ${state.files.length} 个文件吗？此操作不可恢复。`, async () => {
        try {
          await dbClear();
        } catch (e) {
          toast('清空失败');
          return;
        }
        [...state.urls.keys()].forEach(releaseUrl);
        state.files = [];
        await updateStats();
        render();
        toast('已清空全部文件');
      });
    });

    // 预览弹窗下载
    $('#previewDownload').addEventListener('click', () => {
      const file = state.files.find((f) => f.id === state.previewId);
      if (file) downloadFile(file);
    });

    // 重命名
    $('#renameConfirm').addEventListener('click', confirmRename);
    $('#renameInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') confirmRename();
    });

    // 确认弹窗
    $('#confirmOk').addEventListener('click', runConfirm);

    // 关闭按钮 / 遮罩
    document.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => closeModal(el.dataset.close));
    });

    // Esc 关闭弹窗
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!$('#confirmModal').hidden) closeModal('confirm');
      else if (!$('#renameModal').hidden) closeModal('rename');
      else if (!$('#previewModal').hidden) closeModal('preview');
    });
  }

  /* ---------------- 启动 ---------------- */
  async function init() {
    bindEvents();

    try {
      db = await openDB();
      state.files = await dbGetAll();
    } catch (e) {
      console.error('初始化存储失败:', e);
      toast('无法访问浏览器本地存储，请更换浏览器或关闭无痕模式');
      state.files = [];
    }

    await updateStats();
    render();
  }

  init();
})();
