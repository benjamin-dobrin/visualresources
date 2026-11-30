// Runs in the browser on every page the editor shows. Makes each element marked with
// data-edit clickable to change its text, adds a "Replace photo" button to each element
// marked with data-edit-image, and publishes everything changed in one go.
(() => {
  const UNPUBLISHED_TEXT_STORAGE_KEY = 'website-editor:unpublished-text';
  const RECENTLY_PUBLISHED_STORAGE_KEY = 'website-editor:recently-published';
  // How long published text keeps being shown here while the live site rebuilds.
  const SHOW_PUBLISHED_TEXT_FOR_MS = 10 * 60 * 1000;
  const MAX_PHOTO_SIDE_PX = 2400;
  const MAX_LOGO_SIDE_PX = 800;
  const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
  const BRAND_RED = '#c8102e';

  /** field marker ("pages:hero.lede") -> text not yet published. Kept across page loads. */
  const unpublishedText = readStorage(UNPUBLISHED_TEXT_STORAGE_KEY, {});
  /** field marker -> { base64 } for photos not yet published. Only kept until the page is left. */
  const unpublishedPhotos = new Map();
  /** field marker -> the text the page showed before any edit, to tell real changes from no-ops. */
  const originalText = {};

  function readStorage(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  }

  function writeStorage(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Storage can be unavailable (private browsing); edits then only last until the page is left.
    }
  }

  // ---------- Reading and writing an element's text ----------

  const isMultiline = (element) => element.hasAttribute('data-edit-multiline');
  // Placeholders, dropdown choices and map labels can't be typed into on the page, so they open a small dialog.
  const editsAttribute = (element) => element.hasAttribute('data-edit-attribute');
  const editsChoices = (element) => element.hasAttribute('data-edit-choices');
  const editsInDialog = (element) => editsAttribute(element) || editsChoices(element) || element.hasAttribute('data-edit-in-dialog');
  // The "Select one…" prompt has an empty value and is not one of the choices.
  const choiceOptions = (select) => [...select.options].filter((option) => option.value !== '');

  function textOf(element) {
    if (editsAttribute(element)) return element.getAttribute(element.dataset.editAttribute) ?? '';
    if (editsChoices(element)) return choiceOptions(element).map((option) => option.textContent.trim()).join('\n');
    if (!isMultiline(element)) return element.textContent.replace(/\s+/g, ' ').trim();
    if (element.isContentEditable) return element.innerText.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
    return [...element.querySelectorAll('p')].map((paragraph) => paragraph.textContent.trim()).join('\n\n');
  }

  function showText(element, text) {
    if (editsAttribute(element)) {
      element.setAttribute(element.dataset.editAttribute, text);
      return;
    }
    if (editsChoices(element)) {
      choiceOptions(element).forEach((option) => option.remove());
      const choices = text.split('\n').map((line) => line.trim()).filter(Boolean);
      element.append(...choices.map((choice) => Object.assign(document.createElement('option'), { textContent: choice })));
      return;
    }
    if (!isMultiline(element)) {
      element.textContent = text;
      return;
    }
    const paragraphs = text.split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter(Boolean);
    element.replaceChildren(...paragraphs.map((paragraph) => Object.assign(document.createElement('p'), { textContent: paragraph })));
  }

  const elementsForField = (field) => document.querySelectorAll(`[data-edit="${CSS.escape(field)}"]`);

  // ---------- Text editing ----------

  function startEditing(element) {
    if (element.isContentEditable) return;
    const field = element.dataset.edit;
    originalText[field] ??= textOf(element);
    if (editsInDialog(element)) {
      editInDialog(element);
      return;
    }
    if (isMultiline(element)) {
      element.textContent = textOf(element);
      element.style.whiteSpace = 'pre-wrap';
    }
    element.contentEditable = 'plaintext-only';
    if (element.contentEditable !== 'plaintext-only') element.contentEditable = 'true';
    element.focus();
  }

  function stopEditing(element) {
    const field = element.dataset.edit;
    let text = textOf(element);
    if (text === '') {
      text = unpublishedText[field] ?? originalText[field];
      setStatus('Text can\'t be left empty, so the previous text was put back.', 'error');
    }
    element.removeAttribute('contenteditable');
    element.style.whiteSpace = '';
    recordTextChange(field, text);
  }

  function recordTextChange(field, text) {
    if (text === originalText[field]) delete unpublishedText[field];
    else unpublishedText[field] = text;
    writeStorage(UNPUBLISHED_TEXT_STORAGE_KEY, unpublishedText);
    for (const element of elementsForField(field)) {
      if (!element.isContentEditable) showText(element, text);
      element.classList.toggle('website-editor-changed', field in unpublishedText);
    }
    updateToolbar();
  }

  document.addEventListener('pointerdown', (event) => {
    const element = event.target.closest('[data-edit]');
    if (!element) return;
    // Stops a dropdown from opening or an input from taking focus; the dialog edits it instead.
    if (editsInDialog(element)) event.preventDefault();
    startEditing(element);
  }, true);

  const dialog = document.createElement('dialog');
  dialog.className = 'website-editor-dialog';
  dialog.innerHTML = `
    <form method="dialog">
      <label><span class="website-editor-dialog-title"></span><textarea rows="8"></textarea></label>
      <div><button value="cancel" type="submit">Cancel</button> <button value="save" type="submit" class="website-editor-publish">Done</button></div>
    </form>`;

  function editInDialog(element) {
    const field = element.dataset.edit;
    const textarea = dialog.querySelector('textarea');
    const choices = editsChoices(element);
    dialog.querySelector('.website-editor-dialog-title').textContent = choices
      ? 'Dropdown choices, one per line'
      : editsAttribute(element) ? 'Grey hint text shown inside the empty box' : 'Map label';
    textarea.rows = choices ? 10 : 2;
    textarea.value = textOf(element);
    dialog.onclose = () => {
      if (dialog.returnValue !== 'save') return;
      const text = choices ? textarea.value.split('\n').map((line) => line.trim()).filter(Boolean).join('\n') : textarea.value.replace(/\s+/g, ' ').trim();
      if (text === '') {
        setStatus('This can\'t be left empty, so nothing was changed.', 'error');
        return;
      }
      recordTextChange(field, text);
    };
    dialog.returnValue = '';
    dialog.showModal();
    textarea.focus();
  }

  // Editable text inside a link or button is edited instead of followed.
  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-edit]')) event.preventDefault();
  }, true);

  document.addEventListener('focusout', (event) => {
    if (event.target.matches?.('[data-edit][contenteditable]')) stopEditing(event.target);
  });

  document.addEventListener('keydown', (event) => {
    const element = event.target.closest?.('[data-edit][contenteditable]');
    if (!element) return;
    const finishesEditing = event.key === 'Escape' || (event.key === 'Enter' && !isMultiline(element));
    if (finishesEditing) {
      event.preventDefault();
      element.blur();
    } else if (event.key === ' ' && element.closest('button')) {
      // Inside a button the space bar would press the button instead of typing a space.
      event.preventDefault();
      document.execCommand('insertText', false, ' ');
    }
  });

  // Pasting always inserts plain text, so formatting from Word or a web page never comes along.
  document.addEventListener('paste', (event) => {
    if (!event.target.closest?.('[data-edit][contenteditable]')) return;
    event.preventDefault();
    document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
  });

  // ---------- Photos ----------

  function addPhotoButton(container) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'website-editor-photo-button';
    const acceptsVideo = container.hasAttribute('data-edit-accepts-video');
    const isLogo = container.hasAttribute('data-edit-logo');
    button.textContent = isLogo ? 'Replace logo' : acceptsVideo ? 'Replace with photo or video' : container.querySelector('img') ? 'Replace photo' : 'Add photo';
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      choosePhoto(container.dataset.editImage, { acceptsVideo, isLogo });
    });
    container.append(button);
  }

  function choosePhoto(field, { acceptsVideo, isLogo }) {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: acceptsVideo ? 'image/*,video/mp4' : 'image/*' });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      const isVideo = file.type === 'video/mp4';
      if (isVideo && file.size > MAX_VIDEO_BYTES) {
        setStatus('That video is over 25 MB. Export a shorter or smaller MP4.', 'error');
        return;
      }
      try {
        setStatus(isVideo ? 'Preparing video…' : 'Preparing photo…');
        // Videos are uploaded as they are; photos are shrunk first.
        const { base64, previewUrl } = isVideo
          ? { base64: await fileToBase64(file), previewUrl: URL.createObjectURL(file) }
          : await shrinkPhoto(file, { isLogo });
        unpublishedPhotos.set(field, { base64 });
        for (const container of document.querySelectorAll(`[data-edit-image="${CSS.escape(field)}"]`)) showPhoto(container, previewUrl, isVideo);
        updateToolbar();
      } catch {
        setStatus(acceptsVideo ? 'That file could not be opened. Try a JPG, PNG or MP4 file.' : 'That photo could not be opened. Try a JPG or PNG file.', 'error');
      }
    });
    input.click();
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  /**
   * Scales a photo down to MAX_PHOTO_SIDE_PX on its longest side and saves it as a JPG. Logos are
   * scaled to MAX_LOGO_SIDE_PX and saved as a PNG, so a transparent background stays transparent.
   */
  async function shrinkPhoto(file, { isLogo }) {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, (isLogo ? MAX_LOGO_SIDE_PX : MAX_PHOTO_SIDE_PX) / Math.max(bitmap.width, bitmap.height));
    const canvas = Object.assign(document.createElement('canvas'), {
      width: Math.round(bitmap.width * scale),
      height: Math.round(bitmap.height * scale),
    });
    const context = canvas.getContext('2d');
    if (!isLogo) {
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => (isLogo ? canvas.toBlob(resolve, 'image/png') : canvas.toBlob(resolve, 'image/jpeg', 0.85)));
    return { base64: await fileToBase64(blob), previewUrl: URL.createObjectURL(blob) };
  }

  function showPhoto(container, previewUrl, isVideo = false) {
    const button = container.querySelector('.website-editor-photo-button');
    const existingImage = container.querySelector('img');
    if (existingImage && !isVideo) {
      existingImage.removeAttribute('srcset');
      existingImage.src = previewUrl;
    } else {
      // A placeholder, the animated map, or a switch between photo and video: replace what is shown.
      const preview = isVideo
        ? Object.assign(document.createElement('video'), { src: previewUrl, autoplay: true, muted: true, loop: true, playsInline: true })
        : Object.assign(document.createElement('img'), { src: previewUrl });
      preview.style.cssText = 'display:block;width:100%;height:100%;object-fit:cover;';
      container.classList.remove('placeholder');
      container.removeAttribute('data-tone');
      container.replaceChildren(preview, button);
    }
    container.classList.add('website-editor-changed');
    if (!container.hasAttribute('data-edit-accepts-video') && !container.hasAttribute('data-edit-logo')) button.textContent = 'Replace photo';
  }

  // Unpublished photos only live in this page, so warn before leaving it.
  window.addEventListener('beforeunload', (event) => {
    if (unpublishedPhotos.size > 0) event.preventDefault();
  });

  // ---------- Toolbar and publishing ----------

  const toolbar = document.createElement('div');
  toolbar.className = 'website-editor-toolbar';
  toolbar.innerHTML = `
    <span class="website-editor-hint">Editing mode: click outlined text to change it.</span>
    <span class="website-editor-status" role="status"></span>
    <button type="button" class="website-editor-discard">Discard changes</button>
    <button type="button" class="website-editor-publish">Publish</button>`;
  const statusText = toolbar.querySelector('.website-editor-status');
  const discardButton = toolbar.querySelector('.website-editor-discard');
  const publishButton = toolbar.querySelector('.website-editor-publish');

  const unpublishedCount = () => Object.keys(unpublishedText).length + unpublishedPhotos.size;

  function setStatus(message, tone = '') {
    statusText.textContent = message;
    statusText.dataset.tone = tone;
  }

  function updateToolbar() {
    const count = unpublishedCount();
    publishButton.disabled = count === 0;
    discardButton.hidden = count === 0;
    if (count > 0) setStatus(`${count} unpublished change${count === 1 ? '' : 's'}`);
  }

  discardButton.addEventListener('click', () => {
    if (!confirm(`Throw away ${unpublishedCount()} unpublished change(s)?`)) return;
    writeStorage(UNPUBLISHED_TEXT_STORAGE_KEY, {});
    unpublishedPhotos.clear();
    location.reload();
  });

  publishButton.addEventListener('click', async () => {
    document.activeElement?.blur();
    publishButton.disabled = true;
    setStatus('Publishing…');
    try {
      const response = await fetch('/api/publish', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          textChanges: Object.entries(unpublishedText).map(([field, value]) => ({ field, value })),
          photoChanges: [...unpublishedPhotos].map(([field, { base64 }]) => ({ field, base64 })),
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? 'Publishing failed. Try again in a minute.');

      const recentlyPublished = readStorage(RECENTLY_PUBLISHED_STORAGE_KEY, { text: {} });
      writeStorage(RECENTLY_PUBLISHED_STORAGE_KEY, { publishedAt: Date.now(), text: { ...recentlyPublished.text, ...unpublishedText } });
      for (const field of Object.keys(unpublishedText)) originalText[field] = unpublishedText[field];
      for (const key of Object.keys(unpublishedText)) delete unpublishedText[key];
      writeStorage(UNPUBLISHED_TEXT_STORAGE_KEY, unpublishedText);
      unpublishedPhotos.clear();
      document.querySelectorAll('.website-editor-changed').forEach((element) => element.classList.remove('website-editor-changed'));
      updateToolbar();
      setStatus('Published! The live site updates in about 2 minutes.', 'success');
    } catch (error) {
      publishButton.disabled = false;
      setStatus(error.message, 'error');
    }
  });

  // ---------- Start-up ----------

  const style = document.createElement('style');
  style.textContent = `
    [data-edit] { outline: 1px dashed rgba(200, 16, 46, 0.35); outline-offset: 3px; cursor: text; }
    [data-edit]:hover { outline: 2px dashed ${BRAND_RED}; }
    svg [data-edit] { text-decoration: underline dashed ${BRAND_RED}; cursor: pointer; }
    svg .pin .label { opacity: 1; }
    [data-edit][contenteditable] { outline: 2px solid ${BRAND_RED}; background: rgba(255, 230, 0, 0.18); }
    .website-editor-changed { outline: 2px solid #e8a200 !important; }
    [data-edit-image] { position: relative; }
    .website-editor-photo-button { position: absolute; top: 12px; left: 12px; z-index: 5; }
    .website-editor-toolbar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 2147483647; display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; padding: 12px 16px; background: #201c1b; color: #f6f2ea; font: 15px/1.4 system-ui, sans-serif; box-shadow: 0 -2px 12px rgba(0, 0, 0, 0.25); }
    .website-editor-hint { opacity: 0.75; }
    .website-editor-status { flex: 1; font-weight: 600; }
    .website-editor-status[data-tone="success"] { color: #7fd88f; }
    .website-editor-status[data-tone="error"] { color: #ff8a8a; }
    .website-editor-toolbar button, .website-editor-photo-button { font: 600 15px/1 system-ui, sans-serif; padding: 11px 16px; border-radius: 6px; border: 0; cursor: pointer; }
    .website-editor-publish { background: ${BRAND_RED}; color: #fff; }
    .website-editor-publish:disabled { opacity: 0.4; cursor: default; }
    .website-editor-discard { background: transparent; color: #f6f2ea; border: 1px solid rgba(246, 242, 234, 0.4) !important; }
    .website-editor-photo-button { background: #fff; color: #201c1b; box-shadow: 0 1px 6px rgba(0, 0, 0, 0.3); }
    [data-edit-logo] .website-editor-photo-button { top: -10px; left: 50%; transform: translateX(-50%); padding: 6px 9px; font-size: 12px; white-space: nowrap; opacity: 0; }
    [data-edit-logo]:hover .website-editor-photo-button, [data-edit-logo] .website-editor-photo-button:focus { opacity: 1; }
    [data-edit-reveal]::before { content: "Shown after the form is sent: "; display: block; font: 600 11px/1.4 system-ui, sans-serif; letter-spacing: 0.04em; text-transform: uppercase; opacity: 0.6; margin-bottom: 4px; }
    .website-editor-dialog { border: 0; border-radius: 10px; padding: 24px; width: min(480px, calc(100vw - 32px)); box-shadow: 0 8px 40px rgba(0, 0, 0, 0.3); font: 15px/1.4 system-ui, sans-serif; }
    .website-editor-dialog label { display: flex; flex-direction: column; gap: 10px; font-weight: 600; }
    .website-editor-dialog textarea { font: 15px/1.5 system-ui, sans-serif; padding: 10px; border: 1px solid #b9b2a6; border-radius: 6px; }
    .website-editor-dialog div { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
    .website-editor-dialog button { font: 600 15px/1 system-ui, sans-serif; padding: 11px 16px; border-radius: 6px; border: 1px solid #b9b2a6; background: #fff; cursor: pointer; }
    .website-editor-dialog button.website-editor-publish { border: 0; background: ${BRAND_RED}; color: #fff; }
    body { padding-bottom: 72px; }`;
  document.head.append(style);
  document.body.append(toolbar, dialog);
  document.querySelectorAll('[data-edit-image]').forEach(addPhotoButton);
  document.querySelectorAll('[data-edit-reveal]').forEach((message) => message.removeAttribute('hidden'));

  // Text published in the last few minutes may not be live yet, so keep showing it.
  const recentlyPublished = readStorage(RECENTLY_PUBLISHED_STORAGE_KEY, { text: {} });
  if (Date.now() - (recentlyPublished.publishedAt ?? 0) < SHOW_PUBLISHED_TEXT_FOR_MS) {
    for (const [field, text] of Object.entries(recentlyPublished.text)) {
      for (const element of elementsForField(field)) {
        originalText[field] = text;
        showText(element, text);
      }
    }
  } else {
    writeStorage(RECENTLY_PUBLISHED_STORAGE_KEY, { text: {} });
  }

  for (const [field, text] of Object.entries(unpublishedText)) {
    for (const element of elementsForField(field)) {
      originalText[field] ??= textOf(element);
      showText(element, text);
      element.classList.add('website-editor-changed');
    }
  }
  updateToolbar();
})();
