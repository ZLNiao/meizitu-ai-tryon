const state = {
  items: [],
  collection: 'all',
  season: 'all',
  query: '',
  favorites: new Set(JSON.parse(localStorage.getItem('meizitu:favorites') || '[]')),
  previewUrls: { person: [], garments: [] },
};

const $ = (selector) => document.querySelector(selector);
const grid = $('#catalog-grid');
const catalogStatus = $('#catalog-status');
const generationStatus = $('#generation-status');

function seasonLabel(value) {
  return ({ spring: '春', summer: '夏', autumn: '秋', winter: '冬', party: '派对' })[value] || '未分类';
}

function matches(item) {
  const query = state.query.trim().toLocaleLowerCase();
  const text = [item.title, ...(item.tags || [])].join(' ').toLocaleLowerCase();
  const collectionMatches = state.collection === 'all'
    || (state.collection === 'favorites' && state.favorites.has(item.id))
    || item.collection === state.collection;
  const seasonMatches = state.season === 'all' || item.season === state.season;
  return collectionMatches && seasonMatches && (!query || text.includes(query));
}

function renderCatalog() {
  const visibleItems = state.items.filter(matches);
  grid.replaceChildren();
  catalogStatus.textContent = `${visibleItems.length} 个演示条目 · 图片素材尚未加入`;
  if (!visibleItems.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = '没有匹配的条目。可以调整筛选；正式发布前请补充有公开授权的目录数据。';
    grid.append(empty);
    return;
  }

  for (const item of visibleItems) {
    const card = document.createElement('article');
    card.className = 'catalog-card';
    const imageWrap = document.createElement('div');
    imageWrap.className = 'catalog-image';
    if (item.image) {
      const image = document.createElement('img');
      image.src = item.image;
      image.alt = `${item.title}服装参考图`;
      image.loading = 'lazy';
      imageWrap.append(image);
    } else {
      const glyph = document.createElement('span');
      glyph.className = 'catalog-glyph';
      glyph.setAttribute('aria-hidden', 'true');
      glyph.textContent = item.collection === 'anime' ? '漫' : '衣';
      imageWrap.append(glyph);
    }
    const demoLabel = document.createElement('span');
    demoLabel.className = 'demo-label';
    demoLabel.textContent = item.demo ? '占位示例' : '目录条目';
    imageWrap.append(demoLabel);

    const favorite = document.createElement('button');
    favorite.className = 'favorite-button';
    favorite.type = 'button';
    favorite.setAttribute('aria-label', state.favorites.has(item.id) ? '取消收藏' : '收藏');
    favorite.setAttribute('aria-pressed', String(state.favorites.has(item.id)));
    favorite.textContent = state.favorites.has(item.id) ? '♥' : '♡';
    favorite.addEventListener('click', () => toggleFavorite(item.id));
    imageWrap.append(favorite);

    const meta = document.createElement('div');
    meta.className = 'card-meta';
    const title = document.createElement('h3');
    title.textContent = item.title;
    const season = document.createElement('span');
    season.textContent = seasonLabel(item.season);
    meta.append(title, season);

    const tags = document.createElement('div');
    tags.className = 'card-tags';
    for (const tag of item.tags || []) {
      const chip = document.createElement('span');
      chip.textContent = tag;
      tags.append(chip);
    }
    card.append(imageWrap, meta, tags);
    grid.append(card);
  }
}

function toggleFavorite(id) {
  if (state.favorites.has(id)) state.favorites.delete(id);
  else state.favorites.add(id);
  localStorage.setItem('meizitu:favorites', JSON.stringify([...state.favorites]));
  renderCatalog();
}

function validateFiles(files, maxCount, label) {
  const accepted = new Set(['image/jpeg', 'image/png', 'image/webp']);
  if (files.length > maxCount) throw new Error(`${label}最多上传 ${maxCount} 张。`);
  for (const file of files) {
    if (!accepted.has(file.type)) throw new Error(`${label}仅支持 JPG、PNG 或 WebP。`);
    if (file.size > 8 * 1024 * 1024) throw new Error(`${file.name} 超过 8 MB。`);
  }
}

function showPreviews(input, target, single = false) {
  const files = [...input.files];
  target.replaceChildren();
  const previewKey = single ? 'person' : 'garments';
  for (const url of state.previewUrls[previewKey]) URL.revokeObjectURL(url);
  state.previewUrls[previewKey] = [];
  try {
    validateFiles(files, single ? 1 : 2, single ? '人物照片' : '服装参考图');
    state.previewUrls[previewKey] = files.map((file) => URL.createObjectURL(file));
    state.previewUrls[previewKey].forEach((url) => {
      const img = document.createElement('img');
      img.className = single ? 'upload-preview' : 'preview-thumb';
      img.src = url;
      img.alt = single ? '人物照片本地预览' : '服装参考图本地预览';
      target.append(img);
    });
    generationStatus.textContent = '';
    generationStatus.classList.remove('error');
  } catch (error) {
    input.value = '';
    generationStatus.textContent = error.message;
    generationStatus.classList.add('error');
  }
}

async function checkProvider() {
  const status = $('#provider-status');
  try {
    const response = await fetch('/api/health');
    const data = await response.json();
    status.textContent = data.modelConfigured ? '模型服务已配置' : '模型服务未配置（可先浏览原型）';
  } catch {
    status.textContent = '本地服务未连接';
  }
}

async function submitTryOn(event) {
  event.preventDefault();
  const personInput = $('#person-image');
  const garmentInput = $('#garment-images');
  const person = personInput.files[0];
  const garments = [...garmentInput.files];
  const resultWrap = $('#result-wrap');
  const button = $('#generate-button');
  resultWrap.classList.add('hidden');
  generationStatus.classList.remove('error');
  try {
    if (!person || !garments.length) throw new Error('请先上传人物照片和至少一张服装图。');
    validateFiles([person], 1, '人物照片');
    validateFiles(garments, 2, '服装参考图');
    const form = new FormData();
    form.append('person', person, person.name);
    for (const file of garments) form.append('garments', file, file.name);
    form.append('prompt', $('#prompt').value.trim());
    button.disabled = true;
    generationStatus.textContent = '正在连接你配置的模型服务…';
    const response = await fetch('/api/try-on', { method: 'POST', body: form });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `生成失败（HTTP ${response.status}）。`);
    const resultImage = $('#result-image');
    if (data.imageDataUrl) resultImage.src = data.imageDataUrl;
    else if (data.imageUrl) resultImage.src = data.imageUrl;
    else throw new Error('模型服务没有返回可显示的图像。');
    resultWrap.classList.remove('hidden');
    generationStatus.textContent = '生成完成。请自行检查图像细节。';
  } catch (error) {
    generationStatus.textContent = error.message;
    generationStatus.classList.add('error');
  } finally {
    button.disabled = false;
  }
}

for (const button of document.querySelectorAll('[data-collection]')) {
  button.addEventListener('click', () => {
    state.collection = button.dataset.collection;
    for (const chip of document.querySelectorAll('[data-collection]')) {
      const active = chip === button;
      chip.classList.toggle('active', active);
      chip.setAttribute('aria-pressed', String(active));
    }
    renderCatalog();
  });
}

$('#search').addEventListener('input', (event) => {
  state.query = event.target.value;
  renderCatalog();
});
$('#season').addEventListener('change', (event) => {
  state.season = event.target.value;
  renderCatalog();
});
$('#person-image').addEventListener('change', (event) => showPreviews(event.target, $('#person-preview'), true));
$('#garment-images').addEventListener('change', (event) => showPreviews(event.target, $('#garment-previews')));
$('#tryon-form').addEventListener('submit', submitTryOn);

try {
  const response = await fetch('/catalog.json');
  if (!response.ok) throw new Error('目录加载失败');
  const data = await response.json();
  state.items = Array.isArray(data.items) ? data.items : [];
  renderCatalog();
} catch {
  catalogStatus.textContent = '目录加载失败，请检查 public/catalog.json。';
}
checkProvider();
