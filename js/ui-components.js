/** Бюрократичні UI-компоненти. */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function el(className, html = '') {
  const node = document.createElement('div');
  node.className = className;
  node.innerHTML = html;
  return node;
}

/** steps: [{ label, count }]; activeStep: індекс. */
export function renderStepper(steps, activeStep, onStepClick) {
  const node = el('stepper', steps.map((s, i) => `
    <button type="button" class="step ${i === activeStep ? 'active' : ''}" data-i="${i}">
      <b>${i + 1}</b>${escapeHtml(s.label)} (${s.count})
    </button>`).join('<span class="step-line"></span>'));
  node.addEventListener('click', e => {
    const step = e.target.closest('.step');
    if (step) onStepClick?.(Number(step.dataset.i));
  });
  return node;
}

document.addEventListener('click', e => {
  document.querySelectorAll('.menu').forEach(menu => {
    if (!menu.parentElement.contains(e.target)) menu.hidden = true;
  });
});

/**
 * columns: [{ key, label, render?(row) }]  (render повертає безпечний HTML)
 * actions: [{ label, min = 0, max = Infinity, onClick(selectedRows) }]
 */
export function renderEdeboTable({ title, columns, rows, actions = [], onRowSelect,
  hideInactive = true, onToggleInactive }) {
  const selected = new Set();
  const node = el('block', `
    <div class="block-head">
      <h3>${escapeHtml(title)}</h3>
      <label><input type="checkbox" class="hide-inactive" ${hideInactive ? 'checked' : ''}> Приховати недіючі записи</label>
      <div class="actions">
        <button type="button" class="btn-actions">Активні дії ⋮</button>
        <div class="menu" hidden>${actions.map((a, i) =>
          `<button type="button" data-a="${i}">${escapeHtml(a.label)}</button>`).join('')}</div>
      </div>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th class="check-col"><input type="checkbox" class="check-all" aria-label="Вибрати всі"></th>
        ${columns.map(c => `<th>${escapeHtml(c.label)}</th>`).join('')}</tr></thead>
      <tbody></tbody>
    </table></div>`);

  const tbody = node.querySelector('tbody');
  const menu = node.querySelector('.menu');
  const checkAll = node.querySelector('.check-all');
  const visible = () => rows.map((row, i) => ({ row, i }))
    .filter(x => !node.querySelector('.hide-inactive').checked || x.row.active !== false);

  function refresh() {
    menu.querySelectorAll('button').forEach(button => {
      const { min = 0, max = Infinity } = actions[button.dataset.a];
      button.disabled = selected.size < min || selected.size > max;
    });
    checkAll.checked = selected.size > 0 && selected.size === visible().length;
    onRowSelect?.([...selected].map(i => rows[i]));
  }

  function draw() {
    selected.clear();
    const list = visible();
    tbody.innerHTML = list.map(({ row, i }) => `
      <tr class="${row.active === false ? 'inactive' : ''}" data-i="${i}">
        <td class="check-col"><input type="checkbox" aria-label="Вибрати рядок"></td>
        ${columns.map(c => `<td>${c.render ? c.render(row) : escapeHtml(row[c.key])}</td>`).join('')}
      </tr>`).join('') || `<tr><td colspan="${columns.length + 1}">Записи відсутні</td></tr>`;
    refresh();
  }

  function mark(tr, on) {
    tr.classList.toggle('selected', on);
    tr.querySelector('input').checked = on;
    selected[on ? 'add' : 'delete'](Number(tr.dataset.i));
  }

  node.addEventListener('change', e => {
    if (e.target === checkAll) {
      tbody.querySelectorAll('tr[data-i]').forEach(tr => mark(tr, checkAll.checked));
      refresh();
    } else if (e.target.classList.contains('hide-inactive')) {
      onToggleInactive?.(e.target.checked);
      draw();
    } else {
      mark(e.target.closest('tr'), e.target.checked);
      refresh();
    }
  });

  node.querySelector('.btn-actions').addEventListener('click', () => { menu.hidden = !menu.hidden; });
  menu.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button || button.disabled) return;
    menu.hidden = true;
    actions[button.dataset.a].onClick?.([...selected].map(i => rows[i]));
  });

  draw();
  return node;
}

export function closeModals() {
  document.querySelectorAll('.overlay').forEach(o => o.remove());
}

document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModals(); });

/** onPrimaryClick(modal): поверніть false, щоб не закривати вікно. */
export function openModal({ title, bodyHtml, primaryBtnText = 'ЗБЕРЕГТИ', onPrimaryClick }) {
  closeModals();
  const overlay = el('overlay', `
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-head">${escapeHtml(title)}</div>
      <div class="modal-body">${bodyHtml}</div>
      <div class="modal-foot">
        <button type="button" class="btn primary">${escapeHtml(primaryBtnText)}</button>
        <button type="button" class="btn secondary">ВІДМІНИТИ</button>
      </div>
    </div>`);
  const primary = overlay.querySelector('.primary');
  primary.addEventListener('click', async () => {
    primary.disabled = true;
    try {
      const result = await onPrimaryClick?.(overlay);
      if (result !== false) overlay.remove();
    } catch (err) {
      alert(`Помилка: ${err.message}`);
    } finally {
      primary.disabled = false;
    }
  });
  overlay.querySelector('.secondary').addEventListener('click', () => overlay.remove());
  document.body.append(overlay);
  overlay.querySelector('input, select, button').focus();
  return overlay;
}

/** ІМІТАЦІЯ підпису: файл і пароль не читаються та нікуди не передаються. */
export function openKepModal(onSuccessCallback) {
  return openModal({
    title: 'Параметри підпису КЕП',
    primaryBtnText: 'ПРИЙНЯТИ',
    bodyHtml: `
      <label class="field">АЦСК / КНЕДП
        <select name="provider">
          <option value="">— оберіть зі списку —</option>
          <option>КНЕДП ДПС</option>
          <option>КНЕДП «Дія»</option>
          <option>КНЕДП АТ КБ «ПриватБанк»</option>
          <option>КНЕДП ТОВ «Центр сертифікації ключів «Україна»</option>
        </select>
      </label>
      <label class="field">Файл ключа (.dat, .pfx, .pk8)<input type="file" name="key" accept=".dat,.pfx,.pk8"></label>
      <label class="field">Пароль<input type="password" name="password" autocomplete="off"></label>
      <p>Підписувач: Ісіков Я. А., старший куратор.</p>
      <p>Демонстраційний режим: не використовуйте справжній ключ і пароль.</p>
      <p class="error"></p>`,
    onPrimaryClick(modal) {
      const field = name => modal.querySelector(`[name="${name}"]`);
      const file = field('key').files[0];
      if (!field('provider').value || !file || !field('password').value || !/\.(dat|pfx|pk8)$/i.test(file.name)) {
        modal.querySelector('.error').textContent = 'Оберіть КНЕДП, файл ключа та введіть пароль.';
        return false;
      }
      const signature = { signer: 'Ісіков Ярослав Андрійович', provider: field('provider').value,
        signedAt: new Date().toISOString(), simulated: true };
      field('password').value = '';
      onSuccessCallback?.(signature);
      return true;
    }
  });
}
