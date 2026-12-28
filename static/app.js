(() => {
  'use strict';

  const FILTERS = {
    gray: { label: 'Gray', description: 'تدرّج رمادي' },
    average: { label: 'Average', description: 'تنعيم المتوسط' },
    median: { label: 'Median', description: 'إزالة التشويش' },
    sobel: { label: 'Sobel', description: 'كشف الحواف' },
    laplacian: { label: 'Laplacian', description: 'إبراز التفاصيل' }
  };
  const MAX_BYTES = 10 * 1024 * 1024;
  const MAX_STEPS = 5;
  const $ = (id) => document.getElementById(id);

  const ui = {
    dropZone: $('dropZone'), imageInput: $('imageInput'), fileSummary: $('fileSummary'),
    fileName: $('fileName'), fileDetails: $('fileDetails'), removeImageButton: $('removeImageButton'),
    resetButton: $('resetButton'), resetInlineButton: $('resetInlineButton'), filtersGrid: $('filtersGrid'),
    selectedFilterName: $('selectedFilterName'), modeControl: $('modeControl'), modeSelect: $('modeSelect'),
    thresholdControl: $('thresholdControl'), thresholdSlider: $('thresholdSlider'), thresholdValue: $('thresholdValue'),
    kernelControl: $('kernelControl'), kernelSize: $('kernelSize'), strengthSlider: $('strengthSlider'),
    strengthValue: $('strengthValue'), addStepButton: $('addStepButton'), queueCount: $('queueCount'),
    queueList: $('queueList'), queueEmpty: $('queueEmpty'), applyButton: $('applyButton'),
    applyButtonText: $('applyButtonText'), noiseSlider: $('noiseSlider'), noiseValue: $('noiseValue'),
    addNoiseButton: $('addNoiseButton'), sourceImage: $('sourceImage'), sourceEmpty: $('sourceEmpty'),
    sourceMeta: $('sourceMeta'), sourceTag: $('sourceTag'), resultImage: $('resultImage'),
    resultEmpty: $('resultEmpty'), resultMeta: $('resultMeta'), resultTag: $('resultTag'),
    resultCount: $('resultCount'), downloadButton: $('downloadButton'), statusBar: $('statusBar'),
    statusMessage: $('statusMessage')
  };

  let uploadedFile = null;
  let currentFile = null;
  let selectedFilter = 'gray';
  let queue = [];
  let busy = false;
  let resultCount = 0;
  let currentObjectUrl = null;
  let resultObjectUrl = null;

  function setStatus(message, state = 'idle') {
    ui.statusBar.dataset.state = state;
    ui.statusMessage.textContent = message;
  }

  function formatBytes(bytes) {
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function readDimensions(file) {
    return new Promise((resolve) => {
      const probeUrl = URL.createObjectURL(file);
      const probe = new Image();
      probe.onload = () => {
        const dimensions = `${probe.naturalWidth} × ${probe.naturalHeight}`;
        URL.revokeObjectURL(probeUrl);
        resolve(dimensions);
      };
      probe.onerror = () => {
        URL.revokeObjectURL(probeUrl);
        resolve('أبعاد غير متاحة');
      };
      probe.src = probeUrl;
    });
  }

  function updateSourceImage(file, dimensions, tag) {
    if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
    currentObjectUrl = URL.createObjectURL(file);
    ui.sourceImage.src = currentObjectUrl;
    ui.sourceImage.hidden = false;
    ui.sourceEmpty.hidden = true;
    ui.sourceMeta.textContent = `${dimensions} · ${formatBytes(file.size)}`;
    ui.sourceTag.textContent = tag;
  }

  function updateFileControls() {
    const hasImage = Boolean(currentFile);
    ui.addStepButton.disabled = !hasImage || busy || queue.length >= MAX_STEPS;
    ui.applyButton.disabled = !hasImage || busy;
    ui.addNoiseButton.disabled = !hasImage || busy;
  }

  async function acceptFile(file) {
    if (!file) return;
    const mime = file.type.toLowerCase();
    const extensionOK = /\.(jpe?g|png)$/i.test(file.name);
    if (!['image/jpeg', 'image/png'].includes(mime) && !(!mime && extensionOK)) {
      setStatus('نوع الملف غير مدعوم. اختر صورة JPG أو PNG.', 'error');
      return;
    }
    if (file.size > MAX_BYTES) {
      setStatus('حجم الصورة أكبر من 10 MB. اختر ملفًا أصغر.', 'error');
      return;
    }
    if (file.size === 0) {
      setStatus('الملف فارغ. اختر صورة صالحة وحاول مجددًا.', 'error');
      return;
    }

    const dimensions = await readDimensions(file);
    uploadedFile = file;
    currentFile = file;
    ui.fileName.textContent = file.name;
    ui.fileDetails.textContent = `${dimensions} · ${formatBytes(file.size)}`;
    ui.fileSummary.hidden = false;
    ui.dropZone.hidden = true;
    ui.resetButton.hidden = true;
    ui.resetInlineButton.hidden = true;
    ui.sourceImage.alt = `معاينة الصورة الحالية: ${file.name}`;
    updateSourceImage(file, dimensions, 'الصورة المرفوعة');
    clearResult();
    queue = [];
    renderQueue();
    updateFileControls();
    setStatus('تم تحميل الصورة. اختر مرشحًا أو أضف ضوضاء للبدء.', 'success');
  }

  function clearResult() {
    if (resultObjectUrl) URL.revokeObjectURL(resultObjectUrl);
    resultObjectUrl = null;
    ui.resultImage.removeAttribute('src');
    ui.resultImage.hidden = true;
    ui.resultEmpty.hidden = false;
    ui.resultMeta.textContent = 'لا توجد نتيجة بعد';
    ui.resultTag.textContent = 'بانتظار التطبيق';
    ui.downloadButton.hidden = true;
    ui.downloadButton.removeAttribute('href');
  }

  function removeImage() {
    uploadedFile = null;
    currentFile = null;
    if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
    currentObjectUrl = null;
    ui.sourceImage.removeAttribute('src');
    ui.sourceImage.hidden = true;
    ui.sourceEmpty.hidden = false;
    ui.sourceMeta.textContent = 'بانتظار صورة';
    ui.sourceTag.textContent = 'الصورة المرفوعة';
    ui.fileSummary.hidden = true;
    ui.dropZone.hidden = false;
    ui.resetButton.hidden = true;
    ui.resetInlineButton.hidden = true;
    ui.imageInput.value = '';
    queue = [];
    renderQueue();
    clearResult();
    updateFileControls();
    setStatus('تمت إزالة الصورة. ارفع صورة أخرى للبدء.', 'idle');
  }

  function resetToUploaded() {
    if (!uploadedFile || busy) return;
    currentFile = uploadedFile;
    readDimensions(uploadedFile).then((dimensions) => {
      if (currentFile !== uploadedFile) return;
      updateSourceImage(uploadedFile, dimensions, 'الصورة المرفوعة');
      ui.sourceImage.alt = `معاينة الصورة الحالية: ${uploadedFile.name}`;
      ui.resetButton.hidden = true;
      ui.resetInlineButton.hidden = true;
      queue = [];
      renderQueue();
      clearResult();
      updateFileControls();
      setStatus('أُعيدت الصورة إلى النسخة المرفوعة الأصلية.', 'success');
    });
  }

  function setSelectedFilter(filter) {
    if (!FILTERS[filter]) return;
    selectedFilter = filter;
    ui.filtersGrid.querySelectorAll('[data-filter]').forEach((button) => {
      const active = button.dataset.filter === filter;
      button.classList.toggle('is-selected', active);
      button.setAttribute('aria-pressed', String(active));
    });
    ui.selectedFilterName.textContent = FILTERS[filter].label;
    const isGray = filter === 'gray';
    const hasKernel = filter === 'average' || filter === 'median';
    ui.modeControl.hidden = !isGray;
    ui.thresholdControl.hidden = !isGray || ui.modeSelect.value !== 'binary';
    ui.kernelControl.hidden = !hasKernel;
  }

  function captureStep() {
    return {
      filter: selectedFilter,
      strength: Number(ui.strengthSlider.value),
      kernel_size: Number(ui.kernelSize.value),
      mode: ui.modeSelect.value,
      threshold: Number(ui.thresholdSlider.value)
    };
  }

  function stepDescription(step) {
    const details = [`مزج ${step.strength}%`];
    if ((step.filter === 'average' || step.filter === 'median') && step.kernel_size) details.push(`نافذة ${step.kernel_size}×${step.kernel_size}`);
    if (step.filter === 'gray') details.push(step.mode === 'binary' ? `ثنائي · عتبة ${step.threshold}` : 'رمادي');
    return details.join(' · ');
  }

  function renderQueue() {
    ui.queueList.replaceChildren();
    queue.forEach((step, index) => {
      const item = document.createElement('li');
      item.className = 'queue-item';
      const number = document.createElement('span');
      number.className = 'queue-number';
      number.textContent = String(index + 1).padStart(2, '0');
      const copy = document.createElement('span');
      copy.className = 'queue-step-copy';
      const name = document.createElement('strong');
      name.textContent = FILTERS[step.filter].label;
      const details = document.createElement('small');
      details.textContent = stepDescription(step);
      copy.append(name, details);
      const actions = document.createElement('span');
      actions.className = 'queue-actions';
      actions.setAttribute('aria-label', `إجراءات الخطوة ${index + 1}`);
      actions.append(
        makeQueueAction('up', index, 'نقل الخطوة إلى الأعلى', index === 0),
        makeQueueAction('down', index, 'نقل الخطوة إلى الأسفل', index === queue.length - 1),
        makeQueueAction('remove', index, 'حذف الخطوة', false)
      );
      item.append(number, copy, actions);
      ui.queueList.append(item);
    });
    ui.queueEmpty.hidden = queue.length > 0;
    ui.queueCount.textContent = `${queue.length} / ${MAX_STEPS}`;
    updateFileControls();
  }

  function makeQueueAction(action, index, label, disabled) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `queue-action${action === 'remove' ? ' remove' : ''}`;
    button.disabled = disabled || busy;
    button.setAttribute('aria-label', label);
    button.title = label;
    const paths = {
      up: '<path d="m4 12 6-6 6 6M10 6v10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
      down: '<path d="m4 8 6 6 6-6M10 14V4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
      remove: '<path d="M5 6h10M8 6V4h4v2m2 0-.6 9H6.6L6 6m2.5 2v4m3-4v4" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>'
    };
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 20 20');
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = paths[action];
    button.append(icon);
    button.addEventListener('click', () => {
      if (busy) return;
      if (action === 'remove') queue.splice(index, 1);
      else {
        const target = action === 'up' ? index - 1 : index + 1;
        [queue[index], queue[target]] = [queue[target], queue[index]];
      }
      renderQueue();
    });
    return button;
  }

  function responseError(payload, fallback) {
    if (!payload) return fallback;
    const detail = payload.error || payload.message || payload.detail;
    return typeof detail === 'string' && detail.trim() ? detail : fallback;
  }

  async function parseResponse(response) {
    const contentType = response.headers.get('content-type') || '';
    let payload;
    if (contentType.includes('application/json')) {
      payload = await response.json();
    } else {
      const text = await response.text();
      try { payload = JSON.parse(text); } catch { payload = { message: text }; }
    }
    if (!response.ok) throw new Error(responseError(payload, `تعذّر تنفيذ الطلب (رمز ${response.status}).`));
    return payload;
  }

  function fileFromDataUrl(dataUrl, filename) {
    return fetch(dataUrl).then((response) => {
      if (!response.ok) throw new Error('تعذّر قراءة الصورة المعالجة.');
      return response.blob();
    }).then((blob) => new File([blob], filename, { type: blob.type || 'image/png' }));
  }

  function normalizeImageData(imageData) {
    if (typeof imageData !== 'string' || !imageData.trim()) throw new Error('لم تصل بيانات الصورة في استجابة الخادم.');
    const value = imageData.trim();
    if (value.startsWith('data:image/')) return value;
    return `data:image/png;base64,${value.replace(/^base64,/, '')}`;
  }

  async function applyProcessing() {
    if (!currentFile || busy) return;
    const steps = queue.length ? queue.map((step) => ({ ...step })) : [captureStep()];
    if (steps.length > MAX_STEPS) {
      setStatus(`الحد الأقصى ${MAX_STEPS} خطوات في السلسلة.`, 'error');
      return;
    }
    busy = true;
    ui.applyButton.classList.add('is-busy');
    ui.applyButtonText.textContent = 'جارٍ تطبيق المعالجة…';
    ui.dropZone.setAttribute('aria-busy', 'true');
    setStatus(`جارٍ معالجة الصورة عبر ${steps.length} ${steps.length === 1 ? 'خطوة' : 'خطوات'}…`, 'loading');
    updateFileControls();
    renderQueue();
    try {
      const form = new FormData();
      form.append('image', currentFile, currentFile.name || 'image.png');
      form.append('steps', JSON.stringify(steps));
      const response = await fetch('/api/process', { method: 'POST', body: form });
      const payload = await parseResponse(response);
      const dataUrl = normalizeImageData(payload.result);
      if (resultObjectUrl) URL.revokeObjectURL(resultObjectUrl);
      const resultFile = await fileFromDataUrl(dataUrl, 'pixel-lab-result.png');
      resultObjectUrl = URL.createObjectURL(resultFile);
      ui.resultImage.src = resultObjectUrl;
      ui.resultImage.hidden = false;
      ui.resultEmpty.hidden = true;
      ui.resultMeta.textContent = `${payload.width || '—'} × ${payload.height || '—'} · PNG`;
      ui.resultTag.textContent = steps.map((step) => FILTERS[step.filter].label).join(' ← ');
      ui.downloadButton.href = resultObjectUrl;
      ui.downloadButton.hidden = false;
      resultCount += 1;
      ui.resultCount.textContent = String(resultCount);
      setStatus(`اكتملت المعالجة بنجاح. عُرضت ${steps.length} ${steps.length === 1 ? 'خطوة' : 'خطوات'} بالترتيب.`, 'success');
    } catch (error) {
      setStatus(error instanceof TypeError ? 'تعذّر الاتصال بالخادم. تحقّق من الاتصال ثم حاول مجددًا.' : (error.message || 'حدث خطأ أثناء معالجة الصورة.'), 'error');
    } finally {
      busy = false;
      ui.applyButton.classList.remove('is-busy');
      ui.applyButtonText.textContent = 'تطبيق المعالجة';
      ui.dropZone.removeAttribute('aria-busy');
      updateFileControls();
      renderQueue();
    }
  }

  async function addNoise() {
    if (!currentFile || busy) return;
    busy = true;
    ui.addNoiseButton.textContent = 'جارٍ إضافة الضوضاء…';
    setStatus('جارٍ إضافة ضوضاء Salt-and-Pepper للصورة الحالية…', 'loading');
    updateFileControls();
    try {
      const form = new FormData();
      form.append('image', currentFile, currentFile.name || 'image.png');
      form.append('amount', String(Number(ui.noiseSlider.value)));
      const response = await fetch('/api/noise', { method: 'POST', body: form });
      const payload = await parseResponse(response);
      const dataUrl = normalizeImageData(payload.image_data);
      const noisyFile = await fileFromDataUrl(dataUrl, 'pixel-lab-noisy.png');
      currentFile = noisyFile;
      updateSourceImage(noisyFile, `${payload.width || '—'} × ${payload.height || '—'}`, 'بعد إضافة الضوضاء');
      ui.sourceImage.alt = 'معاينة الصورة الحالية بعد إضافة الضوضاء';
      ui.resetButton.hidden = false;
      ui.resetInlineButton.hidden = false;
      queue = [];
      renderQueue();
      clearResult();
      setStatus(`أُضيفت ضوضاء بنسبة ${payload.noise_percent ?? ui.noiseSlider.value}%. أصبحت الصورة الجديدة مدخل المعالجة.`, 'success');
    } catch (error) {
      setStatus(error instanceof TypeError ? 'تعذّر الاتصال بالخادم. تحقّق من الاتصال ثم حاول مجددًا.' : (error.message || 'حدث خطأ أثناء إضافة الضوضاء.'), 'error');
    } finally {
      busy = false;
      ui.addNoiseButton.textContent = 'إضافة ضوضاء للصورة الحالية';
      updateFileControls();
      renderQueue();
    }
  }

  ui.imageInput.addEventListener('change', (event) => {
    const [file] = event.target.files || [];
    acceptFile(file);
  });
  ui.dropZone.addEventListener('keydown', (event) => {
    if (event.target === ui.dropZone && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      ui.imageInput.click();
    }
  });
  ['dragenter', 'dragover'].forEach((name) => ui.dropZone.addEventListener(name, (event) => {
    event.preventDefault();
    ui.dropZone.classList.add('is-dragover');
  }));
  ['dragleave', 'dragend'].forEach((name) => ui.dropZone.addEventListener(name, (event) => {
    event.preventDefault();
    if (!ui.dropZone.contains(event.relatedTarget)) ui.dropZone.classList.remove('is-dragover');
  }));
  ui.dropZone.addEventListener('drop', (event) => {
    event.preventDefault();
    ui.dropZone.classList.remove('is-dragover');
    acceptFile(event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0]);
  });
  ui.removeImageButton.addEventListener('click', removeImage);
  ui.resetButton.addEventListener('click', resetToUploaded);
  ui.resetInlineButton.addEventListener('click', resetToUploaded);

  ui.filtersGrid.addEventListener('click', (event) => {
    const button = event.target.closest('[data-filter]');
    if (button) setSelectedFilter(button.dataset.filter);
  });
  ui.modeSelect.addEventListener('change', () => setSelectedFilter(selectedFilter));
  ui.thresholdSlider.addEventListener('input', () => { ui.thresholdValue.value = ui.thresholdSlider.value; ui.thresholdValue.textContent = ui.thresholdSlider.value; });
  ui.strengthSlider.addEventListener('input', () => { ui.strengthValue.value = `${ui.strengthSlider.value}%`; ui.strengthValue.textContent = `${ui.strengthSlider.value}%`; });
  ui.noiseSlider.addEventListener('input', () => { ui.noiseValue.value = `${ui.noiseSlider.value}%`; ui.noiseValue.textContent = `${ui.noiseSlider.value}%`; });
  ui.addStepButton.addEventListener('click', () => {
    if (!currentFile || busy || queue.length >= MAX_STEPS) return;
    queue.push(captureStep());
    renderQueue();
    setStatus(`أُضيف ${FILTERS[selectedFilter].label} إلى سلسلة المعالجة.`, 'success');
  });
  ui.applyButton.addEventListener('click', applyProcessing);
  ui.addNoiseButton.addEventListener('click', addNoise);

  setSelectedFilter(selectedFilter);
  renderQueue();
  updateFileControls();
})();
