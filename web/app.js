(() => {
  const $ = (selector) => document.querySelector(selector);
  const state = { erpFile: null, inventoryFiles: [], result: null, busy: false, presaleUpdate: null };
  const stores = [
    { value: 'DEMOA_US_US', label: 'DEMOA' },
    { value: 'DEMOC_US', label: 'DEMOC' },
    { value: 'DEMOB_US', label: 'DEMOB' },
    { value: 'DEMOD_US', label: 'DEMOD' },
  ];
  let toastTimer;

  const esc = (value) => String(value ?? '').replace(/[&<>'"]/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  })[char]);
  const num = (value) => value === null || value === undefined || value === ''
    ? '?'
    : Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  const statusLabel = (status) => status === 'manual' ? '人工处理' : '可放行';
  const storeLabel = (value) => stores.find((item) => item.value === value)?.label || value || '未知店铺';
  const detectStore = (filename) => {
    const upper = String(filename || '').toUpperCase();
    if (upper.includes('DEMOA')) return 'DEMOA_US_US';
    if (upper.includes('DEMOC')) return 'DEMOC_US';
    if (upper.includes('DEMOB')) return 'DEMOB_US';
    if (upper.includes('DEMOD')) return 'DEMOD_US';
    return '';
  };
  const toast = (message) => {
    const node = $('#toast');
    node.textContent = message;
    node.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove('is-visible'), 2800);
  };
  const ready = () => Boolean(state.erpFile && state.inventoryFiles.length && state.inventoryFiles.every((file) => file.seller));
  const updateReady = () => {
    const canStart = ready();
    $('#audit-button').disabled = state.busy || !canStart;
    $('#upload-state').textContent = canStart ? '文件已就绪' : state.inventoryFiles.length ? '请完成匹配' : '等待文件';
    $('#upload-state').classList.toggle('is-ready', canStart);
    const fileHint = state.erpFile && state.inventoryFiles.length
      ? '文件已准备'
      : state.erpFile ? '还需库存文件' : state.inventoryFiles.length ? '还需 ERP 文件' : '等待文件';
    if ($('#rail-file-count')) $('#rail-file-count').textContent = fileHint;
  };
  const renderFiles = () => {
    $('#erp-file-label').textContent = state.erpFile ? state.erpFile.name : '未选择文件';
    const list = $('#file-list');
    if (!state.inventoryFiles.length) {
      list.innerHTML = '<div class="file-row file-row-empty"><span class="file-name">还没有库存文件</span><span class="map-status is-unknown">待加入</span></div>';
      updateReady();
      return;
    }
    list.innerHTML = state.inventoryFiles.map((file, index) => {
      const options = ['<option value="">请手动匹配</option>']
        .concat(stores.map((store) => `<option value="${store.value}" ${store.value === file.seller ? 'selected' : ''}>${store.label}</option>`))
        .join('');
      return `<div class="file-row">
        <span class="file-name" title="${esc(file.name)}">${esc(file.name)}</span>
        <span class="file-map"><span class="map-status ${file.seller ? '' : 'is-unknown'}">${file.seller ? '已识别' : '需匹配'}</span>
        <select data-map-index="${index}" aria-label="${esc(file.name)} 店铺匹配">${options}</select></span>
      </div>`;
    }).join('');
    list.querySelectorAll('[data-map-index]').forEach((select) => select.addEventListener('change', (event) => {
      state.inventoryFiles[Number(event.target.dataset.mapIndex)].seller = event.target.value;
      renderFiles();
    }));
    updateReady();
  };
  const normalized = (order) => [
    order.order_no, order.seller, order.buyer_id,
    ...(order.reasons || []),
    ...(order.lines || []).flatMap((line) => [line.platform_sku, line.warehouse_sku]),
  ].join(' ').toLowerCase();
  const matchesAuditFilters = ({ search, reason, presale }) => (order) =>
    (!search || normalized(order).includes(search))
      && (!reason || (order.reasons || []).includes(reason))
      && (!presale || (presale === 'presale' ? order.is_presale === true : order.is_presale !== true));
  const orderStore = (order) => order.seller ?? '';
  const shipDays = (order) => order.days_until_latest_ship ?? order.latest_ship_age_days;
  const shipDaysKey = (days) => {
    if (!Number.isInteger(days)) return 'unknown';
    return days < 0 ? 'overdue' : String(days);
  };
  const evidencePill = (label, value) => `<span class="evidence-pill"><small>${label}</small><strong>${value}</strong></span>`;
  const reasonList = (order, manual) => {
    const reasons = order.reasons || [];
    if (!manual) return '<ul class="reason-list pass-reasons"><li>规则全部通过，可直接放行</li></ul>';
    return `<ul class="reason-list">${(reasons.length ? reasons : ['需要人工复核']).map((reason) => `<li>${esc(reason)}</li>`).join('')}</ul>`;
  };
  const lineEvidence = (line) => {
    const evidence = line.evidence || {};
    const lineReasons = line.reasons || [];
    return `<div class="evidence-row">
      <div class="sku-identity">
        <div class="sku-identity-field sku-identity-platform"><span>平台 SKU</span><strong data-copy-sku="${esc(line.platform_sku || '未提供')}" role="button" tabindex="0" title="点击复制 SKU">${esc(line.platform_sku || '未提供')}</strong></div>
        <div class="sku-identity-field sku-identity-warehouse"><span>云仓 SKU</span><strong data-copy-sku="${esc(line.warehouse_sku || '未提供')}" role="button" tabindex="0" title="点击复制 SKU">${esc(line.warehouse_sku || '未提供')}</strong></div>
      </div>
      <div class="evidence-grid">
        ${evidencePill('需求', num(evidence.demand))}
        ${evidencePill('购买数', num(line.qty))}
        ${evidencePill('圈买库存', num(evidence.circle_stock))}
        ${evidencePill('分销库存', num(evidence.distribution_stock))}
        ${evidencePill('成本价', num(evidence.cost_price))}
        ${evidencePill('优惠价', num(evidence.discount_price))}
      </div>
      ${lineReasons.length ? `<div class="line-reason-note">本商品命中：${lineReasons.map((reason) => `<span>${esc(reason)}</span>`).join('')}</div>` : ''}
    </div>`;
  };
  const shipDaysLabel = (days) => {
    if (!Number.isInteger(days)) return '最晚发货日期未知';
    if (days < 0) return `已逾期 ${num(-days)} 天`;
    if (days === 0) return '今天是最晚发货日';
    return `距最晚发货还有 ${num(days)} 天`;
  };
  const card = (order) => {
    const manual = order.status === 'manual';
    const lines = order.lines || [];
    const reasons = order.reasons || [];
    const skuSummary = lines.map((line) => `<span class="summary-sku-line">
      <span class="summary-sku-field"><span class="summary-sku-label">平台 SKU</span><strong class="summary-sku-platform" data-copy-sku="${esc(line.platform_sku || '未提供')}" role="button" tabindex="0" title="点击复制 SKU">${esc(line.platform_sku || '未提供')}</strong></span>
      <span class="summary-sku-field"><span class="summary-sku-label">云仓 SKU</span><strong class="summary-sku-warehouse" data-copy-sku="${esc(line.warehouse_sku || '未提供')}" role="button" tabindex="0" title="点击复制 SKU">${esc(line.warehouse_sku || '未提供')}</strong></span>
      <span class="summary-sku-qty">× ${num(line.qty)}</span>
    </span>`).join('');
    const reasonPreview = manual
      ? reasons.slice(0, 2).map((reason) => `<span class="reason-tag">${esc(reason)}</span>`).join('')
      : '<span class="reason-tag reason-tag-pass">规则全部通过</span>';
    return `<details class="order-card ${manual ? 'manual-card' : 'pass-card'}" data-order-no="${esc(order.order_no)}">
      <summary class="order-summary">
        <span class="status-rail" aria-hidden="true"></span>
        <span class="order-summary-main">
          <span class="order-topline"><button class="order-number copy-order-number" type="button" data-copy-order="${esc(order.order_no)}" title="\u70b9\u51fb\u590d\u5236\u8ba2\u5355\u53f7">${esc(order.order_no)}</button><span class="order-store">${esc(storeLabel(order.seller))}</span>${order.is_presale ? '<span class="order-presale">\u9884\u552e</span>' : ''}</span>
          <span class="order-meta"><span class="order-ship-days">${shipDaysLabel(shipDays(order))}</span><span>buyer_id <b>${esc(order.buyer_id || '?')}</b></span><span>${lines.length} 个商品明细</span><span class="detail-status ${manual ? 'manual' : 'pass'}">${statusLabel(order.status)}</span></span>
          <span class="reason-preview">${reasonPreview}</span>
          <span class="order-footer"><span class="expand-hint"><span class="expand-hint-text">向上展开详情</span><span class="expand-arrow" aria-hidden="true">⌄</span></span></span>
          <span class="summary-skus">${skuSummary || '<span class="summary-sku-label">无商品明细</span>'}</span>
        </span>
      </summary>
      <div class="order-detail">
        <div class="detail-heading"><div><p class="eyebrow">REVIEW NOTES</p><h4>${manual ? '为什么需要人工处理' : '放行依据'}</h4></div><span class="detail-count">${manual ? reasons.length : 0} 条原因</span></div>
        ${order.date_latest_ship ? `<div class="ship-date-note"><span>最晚发货日期</span><strong>${esc(order.date_latest_ship)}</strong></div>` : ''}
        ${reasonList(order, manual)}
        <div class="detail-block"><div class="detail-heading"><div><p class="eyebrow">EVIDENCE</p><h4>库存与价格证据</h4></div><span class="detail-count">${lines.length} 个商品</span></div>${lines.length ? lines.map(lineEvidence).join('') : '<p class="detail-empty">没有可展示的商品明细。</p>'}</div>
        ${order.duplicate_orders?.length ? `<div class="duplicate-note"><strong>关联重复订单</strong><span>${order.duplicate_orders.map((item) => esc(item)).join(' · ')}</span></div>` : ''}
      </div>
    </details>`;
  };
  const groupOrders = (orders) => {
    const entries = [];
    const byWarehouse = new Map();
    for (const order of orders) {
      const lines = order.lines || [];
      const skus = new Set(lines.map((line) => String(line.warehouse_sku || '').trim()));
      // Keep orders with mixed or missing warehouse SKUs intact. Every order is
      // displayed exactly once, and a shared SKU never joins unrelated items.
      if (!lines.length || skus.size !== 1 || skus.has('')) {
        entries.push({ orders: [order] });
        continue;
      }
      const warehouse = skus.values().next().value;
      let entry = byWarehouse.get(warehouse);
      if (!entry) {
        entry = { warehouse, orders: [] };
        byWarehouse.set(warehouse, entry);
        entries.push(entry);
      }
      entry.orders.push(order);
    }
    return entries;
  };
  const groupCard = (group, index) => {
    const { warehouse, orders } = group;
    const quantities = orders.flatMap((order) => order.lines || []).map((line) => line.qty);
    const quantity = quantities.every((qty) => qty !== null && qty !== undefined && qty !== '' && Number.isFinite(Number(qty)))
      ? num(quantities.reduce((total, qty) => total + Number(qty), 0)) : '?';
    const stores = new Set(orders.map((order) => order.seller));
    const reasons = new Map();
    for (const order of orders) {
      for (const reason of new Set(order.reasons || [])) reasons.set(reason, (reasons.get(reason) || 0) + 1);
    }
    const reasonCounts = [...reasons];
    const reasonTitle = reasonCounts.map(([reason, count]) => `${reason}（${count} 单）`).join('；');
    const passed = orders.every((order) => order.status === 'pass');
    const groupStatus = passed
      ? '<span class="group-reason group-reason-pass">规则全部通过</span>'
      : `<span class="group-reasons" title="${esc(reasonTitle)}">${reasonCounts.slice(0, 2).map(([reason, count]) => `<span class="group-reason">${esc(reason)}<small>${count} 单</small></span>`).join('')}${reasonCounts.length > 2 ? `<span class="group-more-reasons">另 ${reasonCounts.length - 2} 项原因，展开查看</span>` : ''}</span>`;
    return `<details class="sku-group" data-group-index="${index}">
      <summary class="sku-group-summary">
        <span class="group-main">
          <span class="group-identity"><span class="group-label">云仓 SKU</span><button class="group-sku" type="button" data-copy-sku="${esc(warehouse)}" title="点击复制云仓 SKU">${esc(warehouse)}</button><span class="group-order-count">${orders.length} 单</span></span>
          <span class="group-metrics"><span>购买合计 <strong class="group-quantity">${quantity} 件</strong></span><span>${stores.size} 个店铺</span><span>相同云仓 SKU，集中处理</span></span>
          ${groupStatus}
        </span>
        <span class="group-actions"><button class="group-copy" type="button" data-copy-group="${index}">复制本组订单号</button><span class="group-expand-hint"><span class="group-expand-label">向上展开 ${orders.length} 笔订单</span><span class="group-arrow" aria-hidden="true">⌃</span></span></span>
      </summary>
      <div class="group-members"><p class="group-members-label">本组 ${orders.length} 笔订单 · 展开订单查看审核详情</p><div class="order-list">${orders.map(card).join('')}</div></div>
    </details>`;
  };
  const attachOrderInteractions = (container, groups) => {
    container.onclick = (event) => {
      const groupCopy = event.target.closest('[data-copy-group]');
      if (groupCopy) {
        event.preventDefault();
        event.stopPropagation();
        const orders = groups[Number(groupCopy.dataset.copyGroup)]?.orders || [];
        const numbers = [...new Set(orders.map((order) => order.order_no).filter(Boolean))];
        if (numbers.length) copyText(numbers.join(' '), `已复制本组 ${numbers.length} 个订单号`);
        return;
      }
      const copyButton = event.target.closest('[data-copy-order], [data-copy-sku]');
      if (copyButton) {
        event.preventDefault();
        event.stopPropagation();
        copyText(copyButton.dataset.copySku ?? copyButton.dataset.copyOrder, copyButton.dataset.copySku !== undefined ? '\u5df2\u590d\u5236 SKU' : '\u5df2\u590d\u5236\u8ba2\u5355\u53f7');
        return;
      }
      const summary = event.target.closest('summary.order-summary, summary.sku-group-summary');
      if (!summary) return;
      event.preventDefault();
      const grouped = summary.classList.contains('sku-group-summary');
      const current = summary.parentElement;
      const anchorTop = summary.getBoundingClientRect().top;
      const expanded = !current.open;
      const setExpanded = (item, open) => {
        item.open = open;
        if (item.classList.contains('sku-group')) {
          const size = groups[Number(item.dataset.groupIndex)].orders.length;
          item.querySelector('.group-expand-label').textContent = open ? '收起本组订单' : `向上展开 ${size} 笔订单`;
          return;
        }
        item.querySelector('.expand-hint-text').textContent = open ? '收起详情' : '向上展开详情';
      };
      const scope = current.closest('.group-members') || container;
      const selector = grouped ? '.sku-group[open], :scope > .order-card[open]' : '.order-card[open]';
      scope.querySelectorAll(selector).forEach((other) => { if (other !== current) setExpanded(other, false); });
      setExpanded(current, expanded);
      // Keep the summary and next order in place as evidence opens above it.
      const offset = summary.getBoundingClientRect().top - anchorTop;
      window.scrollBy({ top: offset, behavior: 'instant' });
    };
    container.onkeydown = (event) => {
      const copySku = event.target.closest('[data-copy-sku]');
      // Native buttons already produce a click for keyboard activation.
      if (!copySku || copySku.tagName === 'BUTTON' || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      event.stopPropagation();
      copyText(copySku.dataset.copySku, '\u5df2\u590d\u5236 SKU');
    };
  };

  const renderOrderList = (container, orders) => {
    const groups = groupOrders(orders);
    container.innerHTML = groups.map((group, index) =>
      group.orders.length > 1 ? groupCard(group, index) : card(group.orders[0])
    ).join('');
    attachOrderInteractions(container, groups);
  };

  const showStoreView = (show) => {
    $('#store-results').hidden = !show;
    $('#manual-results').hidden = show;
    $('#pass-list').hidden = show;
    $('#copy-button').hidden = show;
    document.querySelectorAll('[data-audit-filter]').forEach((field) => { field.hidden = show; });
  };

  const copyStoreOrders = (orders, storeScoped = true) => {
    const numbers = [...new Set(orders.map((order) => order.order_no).filter(Boolean))];
    if (numbers.length) {
      const scope = storeScoped ? '本店' : '筛选的';
      copyText(numbers.join(' '), `已复制${scope} ${numbers.length} 个订单号`);
    }
  };

  const renderStoreResults = (orders) => {
    const byStore = new Map();
    for (const order of orders) {
      const seller = orderStore(order);
      if (!byStore.has(seller)) byStore.set(seller, []);
      byStore.get(seller).push(order);
    }
    const groups = [...byStore];
    const container = $('#store-groups');
    container.innerHTML = groups.map(([seller, storeOrders]) => `
      <section class="store-group">
        <div class="list-toolbar">
          <div><strong>${esc(storeLabel(seller))}</strong><span class="section-count">${storeOrders.length} 单</span></div>
          <button class="button button-secondary list-copy store-copy" type="button">复制本店筛选订单号</button>
        </div>
        <div class="order-list"></div>
      </section>`).join('');
    [...container.children].forEach((section, index) => {
      const [, storeOrders] = groups[index];
      renderOrderList(section.querySelector('.order-list'), storeOrders);
      section.querySelector('.store-copy').addEventListener('click', () => copyStoreOrders(storeOrders));
    });
    $('#store-empty').hidden = groups.length > 0;
  };

  const updateShopFilters = (orders) => {
    const storeFilter = $('#store-filter');
    const hadStore = storeFilter.selectedIndex > 0;
    const selectedStore = storeFilter.value;
    const resultStores = [...new Set(orders.map(orderStore))].sort();
    storeFilter.innerHTML = '<option value="">全部店铺</option>' + resultStores
      .map((store) => `<option value="${esc(store)}">${esc(storeLabel(store))}</option>`).join('');
    storeFilter.selectedIndex = hadStore ? resultStores.indexOf(selectedStore) + 1 : 0;

    const daysFilter = $('#ship-days-filter');
    const selectedDays = daysFilter.value;
    const available = new Set(orders.map((order) => shipDaysKey(shipDays(order))));
    const dayOptions = [...available].filter((key) => key !== 'overdue' && key !== 'unknown')
      .sort((a, b) => Number(a) - Number(b))
      .map((key) => `<option value="${key}">${key === '0' ? '今天到期' : `还有 ${num(key)} 天`}</option>`);
    if (available.has('overdue')) dayOptions.unshift('<option value="overdue">已逾期</option>');
    if (available.has('unknown')) dayOptions.push('<option value="unknown">日期未知</option>');
    daysFilter.innerHTML = '<option value="">不限天数</option>' + dayOptions.join('');
    daysFilter.value = available.has(selectedDays) ? selectedDays : '';
  };

  const updateResultActions = () => {
    const result = state.result;
    const updating = Boolean(result && state.presaleUpdate === result);
    $('#presale-rule').hidden = !result?.run_id;
    $('#presale-days').disabled = updating;
    $('#apply-presale').disabled = updating;
    $('#apply-presale').textContent = updating ? '正在更新…' : '应用到本批次';
    $('#copy-button').disabled = updating || !(result?.summary?.manual_orders > 0);
    $('#copy-pass-button').disabled = updating || !(result?.summary?.pass_orders > 0);
    const canExport = !updating && Boolean(result?.run_id);
    $('#export-button').classList.toggle('is-disabled', !canExport);
    $('#export-button').setAttribute('aria-disabled', String(!canExport));
    if (canExport) $('#export-button').href = `/api/export/${result.run_id}`;
    else $('#export-button').removeAttribute('href');
  };

  const updateStoreCopy = (orders = []) => {
    const button = $('#copy-filtered-store');
    const storeSelected = $('#store-filter').selectedIndex > 0;
    button.textContent = storeSelected ? '复制本店筛选订单号' : '复制筛选订单号';
    button.disabled = !orders.some((order) => order.order_no);
    button.onclick = button.disabled ? null : () => copyStoreOrders(orders, storeSelected);
  };

  const renderResults = () => {
    const result = state.result;
    const byStore = $('#result-view').value === 'store';
    showStoreView(byStore);
    if (!result) {
      updateStoreCopy();
      $('#store-empty').hidden = false;
      return;
    }
    const summary = result.summary || {};
    const orders = result.orders || [];
    const selectedReason = $('#reason-filter').value;
    $('#kpi-total').textContent = summary.total_orders || 0;
    $('#kpi-manual').textContent = summary.manual_orders || 0;
    $('#kpi-pass').textContent = summary.pass_orders || 0;
    $('#kpi-sku').textContent = Object.keys(result.sku_groups || {}).length;
    $('#rail-manual-count').textContent = `${summary.manual_orders || 0} 个订单待处理`;
    $('#rail-pass-count').textContent = `${summary.pass_orders || 0} 个订单可放行`;
    updateShopFilters(orders);
    const storeFilter = $('#store-filter');
    const selectedDays = $('#ship-days-filter').value;
    const matched = orders.filter((order) =>
      (storeFilter.selectedIndex === 0 || orderStore(order) === storeFilter.value)
      && (!selectedDays || shipDaysKey(shipDays(order)) === selectedDays)
    );
    updateStoreCopy(matched);
    updateResultActions();
    if (byStore) {
      renderStoreResults(matched);
      return;
    }

    const reasons = [...new Set(orders.flatMap((order) => order.reasons || []))].sort();
    $('#reason-filter').innerHTML = '<option value="">全部原因</option>' + reasons.map((reason) => `<option value="${esc(reason)}">${esc(reason)}</option>`).join('');
    $('#reason-filter').value = reasons.includes(selectedReason) ? selectedReason : '';
    const visible = matched.filter(matchesAuditFilters({
      search: $('#search-input').value.trim().toLowerCase(),
      reason: $('#reason-filter').value,
      presale: $('#presale-filter').value,
    }));
    const manual = visible.filter((order) => order.status === 'manual');
    const pass = visible.filter((order) => order.status === 'pass');
    $('#manual-section-count').textContent = manual.length;
    $('#pass-section-count').textContent = pass.length;
    renderOrderList($('#manual-list'), manual);
    renderOrderList($('#pass-orders'), pass);
    $('#manual-empty').hidden = manual.length > 0;
    $('#pass-empty').hidden = pass.length > 0;
  };
  const applyPresale = async (event) => {
    event.preventDefault();
    const result = state.result;
    if (!result?.run_id || state.presaleUpdate === result) return;
    const input = $('#presale-days');
    const days = input.valueAsNumber;
    if (!Number.isSafeInteger(days) || days < 1) {
      toast('预售判定天数请输入大于等于 1 的整数');
      return;
    }
    if (days === result.presale_days) return;
    state.presaleUpdate = result;
    updateResultActions();
    try {
      const response = await fetch(`/api/audit/${result.run_id}/presale`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ presale_days: days }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || '更新预售判定失败');
      if (state.result !== result) return;
      state.result = payload;
      input.value = payload.presale_days;
      renderResults();
      toast(`已应用 ${payload.presale_days} 天预售规则，${payload.summary.manual_orders} 个订单需要人工处理`);
    } catch (error) {
      if (state.result === result) {
        input.value = result.presale_days;
        toast(error.message || '更新预售判定失败');
      }
    } finally {
      if (state.presaleUpdate === result) state.presaleUpdate = null;
      updateResultActions();
    }
  };
  const auditFiles = async () => {
    if (!ready()) { toast('请先上传文件并完成店铺匹配'); return; }
    state.busy = true;
    document.body.classList.add('busy');
    updateReady();
    $('#audit-button').innerHTML = '正在审单 <span aria-hidden="true">→</span>';
    try {
      const form = new FormData();
      form.append('erp', state.erpFile, state.erpFile.name);
      const mapping = {};
      state.inventoryFiles.forEach((file) => { form.append('inventory', file.file, file.name); mapping[file.name] = file.seller; });
      form.append('inventory_mapping', JSON.stringify(mapping));
      const response = await fetch('/api/audit', { method: 'POST', body: form });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || '审单失败');
      state.result = payload;
      $('#presale-days').value = payload.presale_days;
      $('#presale-filter').value = '';
      $('#ship-days-filter').value = '';
      renderResults();
      toast(`审单完成：${payload.summary.manual_orders} 个订单需要人工处理`);
      $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (error) {
      toast(error.message || '审单失败');
    } finally {
      state.busy = false;
      document.body.classList.remove('busy');
      updateReady();
      $('#audit-button').innerHTML = '开始审单 <span aria-hidden="true">→</span>';
    }
  };
  const demo = () => {
    state.result = {
      run_id: null,
      summary: { total_orders: 5, manual_orders: 3, pass_orders: 2, total_lines: 6, manual_lines: 3 },
      sku_groups: { 'WH-CHAIR-01': { demand: 2 }, 'WH-SOFA-02': { demand: 1 }, 'WH-LAMP-03': { demand: 1 } },
      orders: [
        { order_no: '114-0000000-0000025', seller: 'DEMOD_US', buyer_id: 'demo_buyer_a', status: 'manual', reasons: ['圈买库存不足', '成本价与分销优惠价差异超过 3'], lines: [{ platform_sku: 'W3434P080023-ZE-HR', warehouse_sku: 'W3434P080023', qty: 1, reasons: ['圈买库存不足', '成本价与分销优惠价差异超过 3'], evidence: { demand: 4, circle_stock: 0, distribution_stock: 2, cost_price: 28, discount_price: 33 } }] },
        { order_no: '112-0000000-0000017', seller: 'DEMOC_US', buyer_id: 'demo_buyer_b', status: 'manual', reasons: ['单个订单购买数量 ≥ 2'], lines: [{ platform_sku: 'W2339S80021-VY-HR', warehouse_sku: 'W2339S80021', qty: 2, reasons: ['单个订单购买数量 ≥ 2'], evidence: { demand: 2, circle_stock: 10, distribution_stock: 0, cost_price: 90, discount_price: 90 } }] },
        { order_no: '112-0000000-0000009', seller: 'DEMOB_US', buyer_id: 'demo_buyer_c', status: 'manual', reasons: ['同一用户重复购买'], duplicate_orders: ['112-0000000-0000010'], lines: [{ platform_sku: 'W1359S80007-XO-TL', warehouse_sku: 'W1359S80008', qty: 1, reasons: ['同一用户重复购买'], evidence: { demand: 2, circle_stock: 0, distribution_stock: 4, cost_price: 120, discount_price: 120 } }] },
        { order_no: '111-0000000-0000001', seller: 'DEMOA_US_US', buyer_id: 'demo_buyer_d', status: 'pass', reasons: [], lines: [{ platform_sku: 'W5515P080025-th-zy', warehouse_sku: 'W5515P080024', qty: 1, reasons: [], evidence: { demand: 1, circle_stock: 8, distribution_stock: 97, cost_price: 172, discount_price: 172 } }] },
        { order_no: '115-0000000-0000030', seller: 'DEMOD_US', buyer_id: 'demo_buyer_e', status: 'pass', reasons: [], lines: [{ platform_sku: 'W9000P001-ZE-HR', warehouse_sku: 'WH-LAMP-03', qty: 1, reasons: [], evidence: { demand: 1, circle_stock: 0, distribution_stock: 8, cost_price: 20, discount_price: 22 } }] },
      ],
    };
    renderResults();
    toast('已加载演示数据，点击订单记录查看原因与证据');
    $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const copyText = async (text, successMessage) => {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else {
        const area = document.createElement('textarea');
        area.value = text;
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        area.remove();
      }
      toast(successMessage);
      return true;
    } catch {
      toast('\u590d\u5236\u5931\u8d25\uff0c\u8bf7\u624b\u52a8\u9009\u4e2d\u8ba2\u5355\u53f7');
      return false;
    }
  };
  const copyOrders = async (status) => {
    const result = state.result;
    if (!result || state.presaleUpdate === result) return;
    const numbers = (result.orders || []).filter((order) => order.status === status).map((order) => order.order_no);
    if (!numbers.length) return;
    let text = numbers.join(' ');
    if (result.run_id) {
      try {
        const response = await fetch('/api/copy-orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ order_numbers: numbers }) });
        text = (await response.json()).text || text;
      } catch {
        // Keep the client-side order list as a fallback if the helper endpoint is unavailable.
      }
    }
    if (state.result === result) {
      await copyText(text, status === 'manual' ? '已复制人工订单号' : '已复制可放行订单号');
    }
  };
  const setListExpanded = (toggle, expanded) => {
    toggle.setAttribute('aria-expanded', String(expanded));
    document.getElementById(toggle.getAttribute('aria-controls')).hidden = !expanded;
    toggle.querySelector('.list-toggle-label').textContent = expanded ? '收起列表' : '展开列表';
  };
  const reset = () => {
    state.erpFile = null;
    state.inventoryFiles = [];
    state.result = null;
    $('#erp-file').value = '';
    $('#inventory-file').value = '';
    renderFiles();
    ['#kpi-total', '#kpi-manual', '#kpi-pass', '#kpi-sku', '#manual-section-count', '#pass-section-count'].forEach((id) => $(id).textContent = '0');
    $('#rail-manual-count').textContent = '等待审单';
    $('#rail-pass-count').textContent = '等待审单';
    $('#manual-list').innerHTML = '';
    $('#pass-orders').innerHTML = '';
    $('#manual-empty').hidden = false;
    $('#pass-empty').hidden = true;
    setListExpanded($('#manual-toggle'), true);
    updateResultActions();
    $('#search-input').value = '';
    $('#result-view').value = 'audit';
    showStoreView(false);
    $('#store-groups').replaceChildren();
    $('#store-empty').hidden = true;
    $('#store-filter').innerHTML = '<option value="">全部店铺</option>';
    $('#ship-days-filter').innerHTML = '<option value="">不限天数</option>';
    updateStoreCopy();
    $('#reason-filter').innerHTML = '<option value="">全部原因</option>';
    $('#presale-filter').value = '';
    setListExpanded($('#pass-toggle'), false);
    toast('已清空，可开始新一轮审单');
  };
  const dropzone = (label, input, handler) => {
    ['dragenter', 'dragover'].forEach((name) => label.addEventListener(name, (event) => { event.preventDefault(); label.classList.add('is-dragging'); }));
    ['dragleave', 'drop'].forEach((name) => label.addEventListener(name, (event) => { event.preventDefault(); label.classList.remove('is-dragging'); }));
    label.addEventListener('drop', (event) => { const files = [...(event.dataTransfer?.files || [])]; if (files.length) handler(files); });
    input.addEventListener('change', () => handler([...input.files]));
  };
  dropzone($('.erp-zone'), $('#erp-file'), (files) => {
    const file = files[0];
    if (!file?.name.toLowerCase().endsWith('.xlsx')) { toast('只支持 .xlsx 文件'); return; }
    state.erpFile = file;
    renderFiles();
  });
  dropzone($('.inventory-zone'), $('#inventory-file'), (files) => {
    const valid = files.filter((file) => file.name.toLowerCase().endsWith('.xlsx'));
    if (valid.length !== files.length) toast('已跳过非 .xlsx 文件');
    state.inventoryFiles = valid.map((file) => ({ file, name: file.name, seller: detectStore(file.name) }));
    renderFiles();
  });
  $('#audit-button').addEventListener('click', auditFiles);
  $('#demo-button').addEventListener('click', demo);
  $('#copy-button').addEventListener('click', () => copyOrders('manual'));
  $('#copy-pass-button').addEventListener('click', () => copyOrders('pass'));
  $('#presale-rule').addEventListener('submit', applyPresale);
  $('#reset-button').addEventListener('click', reset);
  document.querySelectorAll('.list-toggle').forEach((toggle) =>
    toggle.addEventListener('click', () => setListExpanded(toggle, toggle.getAttribute('aria-expanded') !== 'true'))
  );
  document.querySelector('.filter-bar').addEventListener('input', renderResults);
  renderFiles();
})();
