// ==UserScript==
// @name         SYNTAX CRM Call Layout Helper
// @namespace    https://syntaxprinting.com.cn/
// @version      1.0.0
// @description  在 Call列表 页面一键/自动应用自定义的列显示、列宽与每页显示条数，支持多套屏幕配置方案切换、保存、编辑与导入导出。
// @author       Pan Zongqi
// @match        https://syntaxprinting.com.cn/syntax/call/*
// @grant        none
// @updateURL    https://raw.githubusercontent.com/Syntax-Pan/CRM-Call-Layout-Helper/refs/heads/main/CRM-Call-Layout-Helper_1.0.js
// @downloadURL  https://raw.githubusercontent.com/Syntax-Pan/CRM-Call-Layout-Helper/refs/heads/main/CRM-Call-Layout-Helper_1.0.js
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const LEGACY_KEY_V1 = 'syn_call_list_layout_config_v1';
  const STORAGE_KEY_V2 = 'syn_call_list_layout_profiles_v2';
  const BAR_ID = 'syn-layout-helper-bar';
  const MODAL_ID = 'syn-layout-helper-modal';
  const STYLE_ID = 'syn-layout-helper-style';

  let lastRoute = '';
  let autoAppliedForCurrentTable = false;

  // 读取多配置存储（自动兼容迁移 v1 单配置）
  function loadStore() {
    try {
      const rawV2 = localStorage.getItem(STORAGE_KEY_V2);
      if (rawV2) {
        const parsed = JSON.parse(rawV2);
        if (parsed && parsed.profiles && Object.keys(parsed.profiles).length > 0) {
          const activeId = parsed.profiles[parsed.activeProfileId]
            ? parsed.activeProfileId
            : Object.keys(parsed.profiles)[0];
          return {
            autoApply: parsed.autoApply !== false,
            activeProfileId: activeId,
            profiles: parsed.profiles
          };
        }
      }

      // 迁移 v1 配置
      const rawV1 = localStorage.getItem(LEGACY_KEY_V1);
      if (rawV1) {
        const parsedV1 = JSON.parse(rawV1);
        if (parsedV1 && parsedV1.columns) {
          const migrated = {
            autoApply: parsedV1.autoApply !== false,
            activeProfileId: 'default',
            profiles: {
              default: {
                name: '默认配置',
                pageSize: 0,
                columns: parsedV1.columns
              }
            }
          };
          saveStore(migrated);
          return migrated;
        }
      }
    } catch (e) {
      console.warn('[布局助手] 读取配置失败:', e);
    }
    return null;
  }

  function saveStore(store) {
    localStorage.setItem(STORAGE_KEY_V2, JSON.stringify(store));
  }

  function getActiveProfile(store) {
    if (!store || !store.profiles) return null;
    return store.profiles[store.activeProfileId] || Object.values(store.profiles)[0] || null;
  }

  function isTargetPage() {
    return location.href.includes('SynCallList') || !!document.querySelector('.vxe-table .vxe-table--header');
  }

  function getMainVxeTable() {
    const tables = Array.from(document.querySelectorAll('.vxe-table'));
    for (const t of tables) {
      const text = t.querySelector('.vxe-table--header')?.innerText || '';
      if (text.includes('报修时间') || text.includes('机器编号') || text.includes('操作')) {
        return t;
      }
    }
    return tables[0] || null;
  }

  function getToolbarForTable(tableEl) {
    if (!tableEl) return null;
    let parent = tableEl.parentElement;
    for (let i = 0; i < 4 && parent; i++) {
      const tb = parent.querySelector('.vxe-toolbar .vxe-custom--body');
      if (tb) return tb.closest('.vxe-toolbar');
      parent = parent.parentElement;
    }
    return document.querySelector('.vxe-toolbar');
  }

  function makeColKey(title, group) {
    return group ? `${group}::${title}` : title;
  }

  // 读取当前分页“每页条数”
  function readCurrentPageSize() {
    const el = document.querySelector('.ant-pagination-options-size-changer .ant-select-selection-selected-value');
    if (!el) return 0;
    const m = (el.getAttribute('title') || el.innerText || '').match(/\d+/);
    return m ? parseInt(m[0], 10) : 0;
  }

  // 自动切换分页“每页条数”
  function applyPageSize(targetSize) {
    return new Promise((resolve) => {
      if (!targetSize || targetSize <= 0) return resolve(false);
      const current = readCurrentPageSize();
      if (current === targetSize) return resolve(false);

      const changer = document.querySelector('.ant-pagination-options-size-changer');
      const selection = changer?.querySelector('.ant-select-selection');
      if (!selection) return resolve(false);

      const controlsId = selection.getAttribute('aria-controls');
      selection.click();

      setTimeout(() => {
        let dropdown = controlsId ? document.getElementById(controlsId) : null;
        if (!dropdown) {
          dropdown = Array.from(document.querySelectorAll('.ant-select-dropdown'))
            .find((d) => !d.classList.contains('ant-select-dropdown-hidden') && d.innerText.includes('条/页'));
        }
        if (!dropdown) {
          selection.click(); // 收起
          return resolve(false);
        }

        const items = Array.from(dropdown.querySelectorAll('li.ant-select-dropdown-menu-item'));
        const targetItem = items.find((li) => {
          const m = (li.innerText || '').trim().match(/^(\d+)\s*条\/页/);
          return m && parseInt(m[1], 10) === targetSize;
        });

        if (targetItem) {
          targetItem.click();
          resolve(true);
        } else {
          selection.click(); // 未找到匹配项，收起下拉
          resolve(false);
        }
      }, 120);
    });
  }

  function getVueLeafColumns(tableEl) {
    const vm = tableEl?.__vue__;
    if (!vm || typeof vm.getTableColumn !== 'function') return null;
    try {
      const { fullColumn } = vm.getTableColumn();
      if (!Array.isArray(fullColumn) || fullColumn.length === 0) return null;

      return fullColumn
        .filter((c) => c && (c.title || c.type))
        .map((c) => {
          const title = (c.title || c.type || '').trim();
          const parentCol = c.parentId && typeof vm.getColumnById === 'function'
            ? vm.getColumnById(c.parentId)
            : null;
          const group = (parentCol?.title || '').trim();
          const key = makeColKey(title, group);
          const width = parseInt(c.renderWidth || c.width || 100, 10) || 100;
          return {
            key,
            title,
            group,
            visible: c.visible !== false,
            width,
            colObj: c
          };
        });
    } catch (e) {
      console.warn('[布局助手] 读取 Vue fullColumn 失败:', e);
      return null;
    }
  }

  function readCustomOptions(toolbarEl) {
    const body = toolbarEl?.querySelector('.vxe-custom--body');
    if (!body) return [];
    const items = Array.from(body.querySelectorAll('li.vxe-custom--option'));
    const result = [];
    let currentGroup = '';

    for (const li of items) {
      const title = (li.getAttribute('title') || li.innerText || '').trim();
      const isGroup = li.classList.contains('is--group');
      const isLevel1 = li.classList.contains('level--1');
      const isLevel2 = li.classList.contains('level--2');

      if (isGroup) {
        currentGroup = title;
        continue;
      }
      if (isLevel1) {
        currentGroup = '';
      }
      const group = isLevel2 ? currentGroup : '';
      result.push({
        key: makeColKey(title, group),
        title,
        group,
        visible: li.classList.contains('is--checked'),
        el: li
      });
    }
    return result;
  }

  function readDomWidths(tableEl) {
    const widthMap = {};
    const headerTable = tableEl?.querySelector('.vxe-table--header');
    if (!headerTable) return widthMap;

    const cols = Array.from(headerTable.querySelectorAll('colgroup col'));
    const rows = Array.from(headerTable.querySelectorAll('thead tr'));
    if (rows.length === 0) return widthMap;

    const leafHeaders = [];
    if (rows.length === 1) {
      Array.from(rows[0].querySelectorAll('th')).forEach((th, idx) => {
        leafHeaders.push({ title: th.innerText.trim(), group: '', colIdx: idx, th });
      });
    } else {
      const row0 = Array.from(rows[0].querySelectorAll('th'));
      const row1 = Array.from(rows[1].querySelectorAll('th'));
      let r1Ptr = 0;
      let colIdx = 0;
      for (const th of row0) {
        const colspan = parseInt(th.getAttribute('colspan') || '1', 10);
        const rowspan = parseInt(th.getAttribute('rowspan') || '1', 10);
        const title0 = th.innerText.trim();
        if (rowspan >= 2) {
          leafHeaders.push({ title: title0, group: '', colIdx, th });
          colIdx += 1;
        } else {
          for (let k = 0; k < colspan && r1Ptr < row1.length; k++) {
            const subTh = row1[r1Ptr++];
            leafHeaders.push({ title: subTh.innerText.trim(), group: title0, colIdx, th: subTh });
            colIdx += 1;
          }
        }
      }
    }

    for (const h of leafHeaders) {
      const colEl = cols[h.colIdx];
      const w = colEl ? parseInt(colEl.style.width || colEl.offsetWidth || h.th.offsetWidth, 10) : h.th.offsetWidth;
      if (w > 0 && h.title) {
        widthMap[makeColKey(h.title, h.group)] = w;
        if (!widthMap[h.title]) widthMap[h.title] = w;
      }
    }
    return widthMap;
  }

  function collectCurrentColumns(tableEl, toolbarEl) {
    const vueCols = getVueLeafColumns(tableEl);
    const customOpts = readCustomOptions(toolbarEl);
    const domWidths = readDomWidths(tableEl);
    const map = new Map();

    if (vueCols && vueCols.length > 0) {
      for (const vc of vueCols) {
        map.set(vc.key, {
          key: vc.key,
          title: vc.title,
          group: vc.group,
          visible: vc.visible,
          width: domWidths[vc.key] || vc.width || 100
        });
      }
    }

    for (const opt of customOpts) {
      if (!map.has(opt.key)) {
        map.set(opt.key, {
          key: opt.key,
          title: opt.title,
          group: opt.group,
          visible: opt.visible,
          width: domWidths[opt.key] || domWidths[opt.title] || 100
        });
      }
    }

    return Array.from(map.values());
  }

  // 保存当前页面布局到当前选中的配置方案
  function captureCurrentLayout(targetProfileId = null) {
    const tableEl = getMainVxeTable();
    const toolbarEl = getToolbarForTable(tableEl);
    if (!tableEl) {
      showToast('未检测到 Call列表 表格，请等待页面加载完成', 'warn');
      return null;
    }

    const currentCols = collectCurrentColumns(tableEl, toolbarEl);
    if (currentCols.length === 0) {
      showToast('未读取到表格列信息，请稍后再试', 'warn');
      return null;
    }

    const pageSize = readCurrentPageSize();
    let store = loadStore();
    if (!store) {
      store = {
        autoApply: true,
        activeProfileId: 'default',
        profiles: {
          default: { name: '默认配置', pageSize: pageSize || 0, columns: {} }
        }
      };
    }

    const pid = targetProfileId && store.profiles[targetProfileId]
      ? targetProfileId
      : store.activeProfileId;
    const oldProfile = store.profiles[pid] || { name: '默认配置', pageSize: 0, columns: {} };
    const columns = {};

    for (const col of currentCols) {
      const oldCol = oldProfile.columns?.[col.key];
      columns[col.key] = {
        title: col.title,
        group: col.group,
        visible: col.visible,
        width: col.width || oldCol?.width || 100
      };
    }

    store.profiles[pid] = {
      name: oldProfile.name,
      pageSize: pageSize || oldProfile.pageSize || 0,
      columns
    };
    saveStore(store);
    refreshProfileSelect();
    showToast(`已保存至「${oldProfile.name}」（${currentCols.length} 列${pageSize ? `，${pageSize}条/页` : ''}）`, 'success');
    return store;
  }

  function findTargetConfig(columnsCfg, key, title, group) {
    if (columnsCfg[key]) return columnsCfg[key];
    if (!group && columnsCfg[title]) return columnsCfg[title];
    return null;
  }

  function applyDomWidths(tableEl, columnsCfg) {
    const headerTable = tableEl.querySelector('.vxe-table--header');
    const bodyTable = tableEl.querySelector('.vxe-table--body');
    if (!headerTable) return;

    const rows = Array.from(headerTable.querySelectorAll('thead tr'));
    const leafMap = [];
    if (rows.length === 1) {
      Array.from(rows[0].querySelectorAll('th')).forEach((th, idx) => {
        leafMap.push({ title: th.innerText.trim(), group: '', colIdx: idx });
      });
    } else if (rows.length >= 2) {
      const row0 = Array.from(rows[0].querySelectorAll('th'));
      const row1 = Array.from(rows[1].querySelectorAll('th'));
      let r1Ptr = 0;
      let colIdx = 0;
      for (const th of row0) {
        const colspan = parseInt(th.getAttribute('colspan') || '1', 10);
        const rowspan = parseInt(th.getAttribute('rowspan') || '1', 10);
        const title0 = th.innerText.trim();
        if (rowspan >= 2) {
          leafMap.push({ title: title0, group: '', colIdx });
          colIdx += 1;
        } else {
          for (let k = 0; k < colspan && r1Ptr < row1.length; k++) {
            const subTh = row1[r1Ptr++];
            leafMap.push({ title: subTh.innerText.trim(), group: title0, colIdx });
            colIdx += 1;
          }
        }
      }
    }

    const headerCols = Array.from(headerTable.querySelectorAll('colgroup col'));
    const bodyCols = bodyTable ? Array.from(bodyTable.querySelectorAll('colgroup col')) : [];

    for (const item of leafMap) {
      const key = makeColKey(item.title, item.group);
      const target = findTargetConfig(columnsCfg, key, item.title, item.group);
      if (target && target.width > 0) {
        const px = `${target.width}px`;
        if (headerCols[item.colIdx]) headerCols[item.colIdx].style.width = px;
        if (bodyCols[item.colIdx]) bodyCols[item.colIdx].style.width = px;
      }
    }
  }

  function applyColumnsOnly(tableEl, toolbarEl, profile) {
    const vm = tableEl.__vue__;
    const vueCols = getVueLeafColumns(tableEl);

    if (vm && vueCols && vueCols.length > 0) {
      let changedVis = 0;
      for (const vc of vueCols) {
        const target = findTargetConfig(profile.columns, vc.key, vc.title, vc.group);
        if (!target) continue;

        const shouldShow = !!target.visible;
        if (vc.colObj.visible !== shouldShow) {
          vc.colObj.visible = shouldShow;
          changedVis++;
        }
        if (target.width > 0 && vc.colObj.width !== target.width) {
          vc.colObj.width = target.width;
          vc.colObj.renderWidth = target.width;
        }
      }

      if (typeof vm.refreshColumn === 'function') vm.refreshColumn();
      if (typeof vm.recalculate === 'function') vm.recalculate(true);
      window.dispatchEvent(new Event('resize'));
      return changedVis;
    }

    const options = readCustomOptions(toolbarEl);
    let toggledCount = 0;
    for (const opt of options) {
      const target = findTargetConfig(profile.columns, opt.key, opt.title, opt.group);
      if (!target) continue;
      const shouldShow = !!target.visible;
      if (opt.visible !== shouldShow) {
        opt.el.click();
        toggledCount++;
      }
    }

    setTimeout(() => {
      applyDomWidths(tableEl, profile.columns);
      window.dispatchEvent(new Event('resize'));
    }, toggledCount > 0 ? 180 : 30);

    return toggledCount;
  }

  // 一键应用布局（列显隐 + 列宽 + 每页条数）
  async function applyLayout(silent = false) {
    const store = loadStore();
    const profile = getActiveProfile(store);
    if (!profile || !profile.columns || Object.keys(profile.columns).length === 0) {
      if (!silent) showToast('尚未保存过布局！请先手动调好一次后点击「保存当前布局」', 'warn');
      return;
    }

    const tableEl = getMainVxeTable();
    const toolbarEl = getToolbarForTable(tableEl);
    if (!tableEl) {
      if (!silent) showToast('未检测到 Call列表 表格', 'warn');
      return;
    }

    applyColumnsOnly(tableEl, toolbarEl, profile);

    const pageChanged = await applyPageSize(profile.pageSize);
    if (pageChanged) {
      // 切换每页条数会触发数据重新加载，延迟后再校准一次列宽与显隐
      setTimeout(() => {
        const latestTable = getMainVxeTable();
        const latestToolbar = getToolbarForTable(latestTable);
        if (latestTable) applyColumnsOnly(latestTable, latestToolbar, profile);
      }, 600);
    }

    if (!silent) {
      const sizeText = profile.pageSize > 0 ? `，每页 ${profile.pageSize} 条` : '';
      showToast(`已应用「${profile.name}」${sizeText}`, 'success');
    }
  }

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${BAR_ID} {
        position: fixed;
        top: 66px;
        right: 22px;
        z-index: 9999;
        display: flex;
        align-items: center;
        gap: 6px;
        background: rgba(255, 255, 255, 0.96);
        border: 1px solid #d9d9d9;
        border-radius: 6px;
        padding: 5px 8px;
        box-shadow: 0 3px 10px rgba(0,0,0,0.12);
        font-size: 12px;
      }
      #${BAR_ID} select {
        border: 1px solid #d9d9d9;
        border-radius: 4px;
        padding: 3px 6px;
        font-size: 12px;
        color: #333;
        background: #fff;
        max-width: 130px;
        cursor: pointer;
      }
      #${BAR_ID} button {
        border: 1px solid #d9d9d9;
        background: #fff;
        color: #333;
        border-radius: 4px;
        padding: 4px 10px;
        cursor: pointer;
        font-size: 12px;
        line-height: 1.4;
        transition: all 0.2s;
      }
      #${BAR_ID} button:hover {
        border-color: #1890ff;
        color: #1890ff;
      }
      #${BAR_ID} button.primary {
        background: #1890ff;
        border-color: #1890ff;
        color: #fff;
      }
      #${BAR_ID} button.primary:hover {
        background: #40a9ff;
        color: #fff;
      }
      #${MODAL_ID} {
        position: fixed;
        inset: 0;
        z-index: 10000;
        background: rgba(0, 0, 0, 0.45);
        display: flex;
        align-items: center;
        justify-content: center;
      }
      #${MODAL_ID} .syn-modal-box {
        width: 600px;
        max-width: 94vw;
        max-height: 85vh;
        background: #fff;
        border-radius: 8px;
        box-shadow: 0 8px 24px rgba(0,0,0,0.2);
        display: flex;
        flex-direction: column;
        overflow: hidden;
        font-size: 13px;
      }
      #${MODAL_ID} .syn-modal-head {
        padding: 12px 16px;
        border-bottom: 1px solid #f0f0f0;
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-weight: 600;
        font-size: 15px;
      }
      #${MODAL_ID} .syn-profile-bar {
        padding: 10px 16px;
        background: #fafafa;
        border-bottom: 1px solid #f0f0f0;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
      }
      #${MODAL_ID} .syn-profile-bar select,
      #${MODAL_ID} .syn-profile-bar button {
        padding: 4px 8px;
        border: 1px solid #d9d9d9;
        border-radius: 4px;
        background: #fff;
        font-size: 12px;
        cursor: pointer;
      }
      #${MODAL_ID} .syn-profile-bar button:hover {
        border-color: #1890ff;
        color: #1890ff;
      }
      #${MODAL_ID} .syn-modal-body {
        padding: 12px 16px;
        overflow-y: auto;
        flex: 1;
      }
      #${MODAL_ID} table {
        width: 100%;
        border-collapse: collapse;
      }
      #${MODAL_ID} th, #${MODAL_ID} td {
        border-bottom: 1px solid #f0f0f0;
        padding: 6px 8px;
        text-align: left;
      }
      #${MODAL_ID} input[type="number"] {
        width: 80px;
        padding: 3px 6px;
        border: 1px solid #d9d9d9;
        border-radius: 4px;
      }
      #${MODAL_ID} .syn-modal-foot {
        padding: 10px 16px;
        border-top: 1px solid #f0f0f0;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
      }
      #${MODAL_ID} .syn-modal-foot button {
        padding: 5px 10px;
        border: 1px solid #d9d9d9;
        border-radius: 4px;
        background: #fff;
        cursor: pointer;
        font-size: 12px;
      }
      .syn-toast {
        position: fixed;
        top: 20px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 10001;
        padding: 8px 16px;
        border-radius: 4px;
        color: #fff;
        font-size: 13px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.15);
      }
      .syn-toast.success { background: #52c41a; }
      .syn-toast.warn { background: #faad14; }
    `;
    document.head.appendChild(style);
  }

  function showToast(msg, type = 'success') {
    const div = document.createElement('div');
    div.className = `syn-toast ${type}`;
    div.textContent = msg;
    document.body.appendChild(div);
    setTimeout(() => div.remove(), 2800);
  }

  function refreshProfileSelect() {
    const sel = document.getElementById('syn-bar-profile-select');
    if (!sel) return;
    const store = loadStore();
    if (!store || !store.profiles) {
      sel.innerHTML = '<option value="">未保存配置</option>';
      return;
    }
    sel.innerHTML = Object.entries(store.profiles)
      .map(([id, p]) => `<option value="${id}" ${id === store.activeProfileId ? 'selected' : ''}>${p.name}</option>`)
      .join('');
  }

  function openConfigModal() {
    document.getElementById(MODAL_ID)?.remove();

    const tableEl = getMainVxeTable();
    const toolbarEl = getToolbarForTable(tableEl);
    let store = loadStore();

    if (!store) {
      store = captureCurrentLayout();
      if (!store) return;
    }

    let editingId = store.activeProfileId;

    const modal = document.createElement('div');
    modal.id = MODAL_ID;
    document.body.appendChild(modal);

    function ensureProfileColumns(profile) {
      if (!tableEl) return;
      const currentCols = collectCurrentColumns(tableEl, toolbarEl);
      for (const col of currentCols) {
        if (!profile.columns[col.key]) {
          profile.columns[col.key] = {
            title: col.title,
            group: col.group,
            visible: col.visible,
            width: col.width || 100
          };
        }
      }
    }

    function renderModal() {
      const profile = store.profiles[editingId];
      ensureProfileColumns(profile);

      const profileOpts = Object.entries(store.profiles)
        .map(([id, p]) => `<option value="${id}" ${id === editingId ? 'selected' : ''}>${p.name}</option>`)
        .join('');

      const pageSizeOptions = [
        { val: 0, label: '保持当前不修改' },
        { val: 10, label: '10 条/页' },
        { val: 20, label: '20 条/页' },
        { val: 30, label: '30 条/页' },
        { val: 50, label: '50 条/页' },
        { val: 100, label: '100 条/页' }
      ];
      const curSize = profile.pageSize || 0;
      if (curSize > 0 && !pageSizeOptions.some((o) => o.val === curSize)) {
        pageSizeOptions.push({ val: curSize, label: `${curSize} 条/页` });
      }
      const pageSizeOptsHtml = pageSizeOptions
        .map((o) => `<option value="${o.val}" ${o.val === curSize ? 'selected' : ''}>${o.label}</option>`)
        .join('');

      const rowsHtml = Object.entries(profile.columns).map(([key, col]) => `
        <tr data-key="${key.replace(/"/g, '&quot;')}">
          <td><input type="checkbox" class="col-vis" ${col.visible ? 'checked' : ''}></td>
          <td>${col.group ? `<span style="color:#888">${col.group} / </span>` : ''}${col.title}</td>
          <td><input type="number" class="col-width" min="30" max="800" value="${col.width || 100}"> px</td>
        </tr>
      `).join('');

      modal.innerHTML = `
        <div class="syn-modal-box">
          <div class="syn-modal-head">
            <span>Call列表 布局配置</span>
            <label style="font-weight:normal;font-size:12px;cursor:pointer;">
              <input type="checkbox" id="syn-auto-apply" ${store.autoApply ? 'checked' : ''}> 打开页面自动应用当前方案
            </label>
          </div>
          <div class="syn-profile-bar">
            <span>配置方案：</span>
            <select id="syn-modal-profile-select">${profileOpts}</select>
            <button id="syn-new-profile-btn" type="button">+ 新建</button>
            <button id="syn-rename-profile-btn" type="button">重命名</button>
            <button id="syn-del-profile-btn" type="button">删除</button>
            <span style="margin-left:auto;">每页条数：</span>
            <select id="syn-modal-pagesize">${pageSizeOptsHtml}</select>
          </div>
          <div class="syn-modal-body">
            <table>
              <thead>
                <tr><th style="width:50px;">显示</th><th>列名</th><th style="width:120px;">列宽</th></tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
          <div class="syn-modal-foot">
            <div style="display:flex;gap:6px;">
              <button id="syn-export-btn" type="button">导出全部JSON</button>
              <button id="syn-import-btn" type="button">导入JSON</button>
            </div>
            <div style="display:flex;gap:6px;">
              <button id="syn-cancel-btn" type="button">取消</button>
              <button id="syn-save-apply-btn" type="button" style="background:#1890ff;color:#fff;border-color:#1890ff;">保存并应用</button>
            </div>
          </div>
        </div>
      `;

      // 把当前编辑表单写回内存对象（切换方案前保留修改）
      function syncFormToMemory() {
        store.autoApply = modal.querySelector('#syn-auto-apply').checked;
        const p = store.profiles[editingId];
        p.pageSize = parseInt(modal.querySelector('#syn-modal-pagesize').value, 10) || 0;
        const cols = {};
        modal.querySelectorAll('tbody tr').forEach((tr) => {
          const key = tr.getAttribute('data-key');
          const old = p.columns[key];
          cols[key] = {
            title: old.title,
            group: old.group,
            visible: tr.querySelector('.col-vis').checked,
            width: Math.max(30, parseInt(tr.querySelector('.col-width').value, 10) || 100)
          };
        });
        p.columns = cols;
      }

      modal.querySelector('#syn-modal-profile-select').onchange = (e) => {
        syncFormToMemory();
        editingId = e.target.value;
        renderModal();
      };

      modal.querySelector('#syn-new-profile-btn').onclick = () => {
        syncFormToMemory();
        const name = prompt('请输入新配置名称（例如：外接大屏 / 笔记本）：', `配置 ${Object.keys(store.profiles).length + 1}`);
        if (!name || !name.trim()) return;
        const newId = 'p_' + Date.now();
        // 以当前正在页面上显示的布局或当前编辑方案为模板创建
        const clonedCols = JSON.parse(JSON.stringify(store.profiles[editingId].columns));
        store.profiles[newId] = {
          name: name.trim(),
          pageSize: store.profiles[editingId].pageSize || 0,
          columns: clonedCols
        };
        editingId = newId;
        renderModal();
      };

      modal.querySelector('#syn-rename-profile-btn').onclick = () => {
        const curName = store.profiles[editingId].name;
        const newName = prompt('请输入新的配置名称：', curName);
        if (!newName || !newName.trim()) return;
        store.profiles[editingId].name = newName.trim();
        renderModal();
      };

      modal.querySelector('#syn-del-profile-btn').onclick = () => {
        const keys = Object.keys(store.profiles);
        if (keys.length <= 1) {
          showToast('至少需要保留一套配置方案', 'warn');
          return;
        }
        if (!confirm(`确定删除配置「${store.profiles[editingId].name}」吗？`)) return;
        delete store.profiles[editingId];
        editingId = Object.keys(store.profiles)[0];
        if (!store.profiles[store.activeProfileId]) {
          store.activeProfileId = editingId;
        }
        renderModal();
      };

      modal.querySelector('#syn-cancel-btn').onclick = () => modal.remove();
      modal.onclick = (e) => { if (e.target === modal) modal.remove(); };

      modal.querySelector('#syn-save-apply-btn').onclick = () => {
        syncFormToMemory();
        store.activeProfileId = editingId;
        saveStore(store);
        refreshProfileSelect();
        modal.remove();
        applyLayout(false);
      };

      modal.querySelector('#syn-export-btn').onclick = async () => {
        syncFormToMemory();
        const text = JSON.stringify(store, null, 2);
        try {
          await navigator.clipboard.writeText(text);
          showToast('全部配置 JSON 已复制到剪贴板', 'success');
        } catch {
          prompt('请复制以下配置 JSON：', text);
        }
      };

      modal.querySelector('#syn-import-btn').onclick = () => {
        const raw = prompt('请粘贴之前导出的配置 JSON：');
        if (!raw) return;
        try {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.profiles && Object.keys(parsed.profiles).length > 0) {
            store = parsed;
            editingId = store.profiles[store.activeProfileId]
              ? store.activeProfileId
              : Object.keys(store.profiles)[0];
            saveStore(store);
            refreshProfileSelect();
            renderModal();
            showToast('多配置导入成功！', 'success');
          } else if (parsed && parsed.columns) {
            // 兼容旧版单配置 JSON 导入
            const newId = 'p_' + Date.now();
            store.profiles[newId] = {
              name: '导入配置',
              pageSize: parsed.pageSize || 0,
              columns: parsed.columns
            };
            editingId = newId;
            store.activeProfileId = newId;
            saveStore(store);
            refreshProfileSelect();
            renderModal();
            showToast('单套配置已导入为新方案！', 'success');
          } else {
            showToast('JSON 格式不正确', 'warn');
          }
        } catch {
          showToast('JSON 解析失败', 'warn');
        }
      };
    }

    renderModal();
  }

  function injectBar() {
    ensureStyles();
    if (document.getElementById(BAR_ID)) return;

    const bar = document.createElement('div');
    bar.id = BAR_ID;

    const select = document.createElement('select');
    select.id = 'syn-bar-profile-select';
    select.title = '切换屏幕/场景配置方案';
    select.onchange = (e) => {
      const id = e.target.value;
      const store = loadStore();
      if (store && store.profiles[id]) {
        store.activeProfileId = id;
        saveStore(store);
        applyLayout(false);
      }
    };

    const btnApply = document.createElement('button');
    btnApply.className = 'primary';
    btnApply.textContent = '⚡ 一键应用';
    btnApply.onclick = () => applyLayout(false);

    const btnSave = document.createElement('button');
    btnSave.textContent = '💾 保存当前';
    btnSave.onclick = () => captureCurrentLayout();

    const btnEdit = document.createElement('button');
    btnEdit.textContent = '⚙️ 配置';
    btnEdit.onclick = () => openConfigModal();

    bar.append(select, btnApply, btnSave, btnEdit);
    document.body.appendChild(bar);
    refreshProfileSelect();
  }

  function removeBar() {
    document.getElementById(BAR_ID)?.remove();
  }

  function tick() {
    if (location.href !== lastRoute) {
      lastRoute = location.href;
      autoAppliedForCurrentTable = false;
    }

    const tableEl = getMainVxeTable();
    const toolbarEl = getToolbarForTable(tableEl);

    if (isTargetPage() && tableEl && toolbarEl) {
      injectBar();
      if (!autoAppliedForCurrentTable) {
        const store = loadStore();
        if (store && store.autoApply) {
          autoAppliedForCurrentTable = true;
          setTimeout(() => applyLayout(true), 450);
        } else {
          autoAppliedForCurrentTable = true;
        }
      }
    } else {
      removeBar();
      autoAppliedForCurrentTable = false;
    }
  }

  setInterval(tick, 800);
})();
