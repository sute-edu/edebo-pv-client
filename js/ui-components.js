import { supabase, insertRow, updateRow, deleteRow } from './supabase-client.js';

/** Бюрократичні UI-компоненти. */
export function escapeHtml(value) {
  const map = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  };
  return String(value ?? '').replace(/[&<>"']/g, c => map[c]);
}

function el(className, html = '') {
  const node = document.createElement('div');
  node.className = className;
  node.innerHTML = html;
  return node;
}

/** Алгоритмічна перевірка контрольної цифри РНОКПП (ДРФО) */
export function isValidRnokppCode(code) {
  if (!/^\d{10}$/.test(code)) return false;
  const weights = [-1, 5, 7, 9, 4, 6, 10, 5, 7];
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(code[i]) * weights[i];
  const control = ((sum % 11) + 11) % 11 % 10;
  return control === Number(code[9]);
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
  let filterText = '';

  const node = el('block', `
    <div class="block-head">
      <label><input type="checkbox" class="hide-inactive" ${hideInactive ? 'checked' : ''}> Приховати недіючі записи</label>
      <button type="button" class="btn-filter-toggle" title="Швидкий фільтр">⧩</button>
      <div class="actions">
        <button type="button" class="btn-actions">Активні дії ⋮</button>
        <div class="menu" hidden>${actions.map((a, i) =>
          `<button type="button" data-a="${i}">${escapeHtml(a.label)}</button>`).join('')}</div>
      </div>
    </div>
    <div class="filter-row" hidden>
      <input type="text" class="quick-filter" placeholder="Швидкий фільтр по таблиці…">
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th class="check-col"><input type="checkbox" class="check-all" aria-label="Вибрати всі"></th>
        ${columns.map(c => `<th title="${escapeHtml(c.label)}">${escapeHtml(c.label)}<span class="sort-icon">↕</span></th>`).join('')}</tr></thead>
      <tbody></tbody>
    </table></div>`);

  const tbody = node.querySelector('tbody');
  const menu = node.querySelector('.menu');
  const checkAll = node.querySelector('.check-all');
  const filterBtn = node.querySelector('.btn-filter-toggle');
  const filterRow = node.querySelector('.filter-row');
  const filterInput = node.querySelector('.quick-filter');

  const isRowInactive = row => row.is_blocked === true || row.active === false;
  const visible = () => rows.map((row, i) => ({ row, i }))
    .filter(x => !node.querySelector('.hide-inactive').checked || !isRowInactive(x.row))
    .filter(x => {
      if (!filterText) return true;
      const q = filterText.toLowerCase();
      return columns.some(c => String(x.row[c.key] ?? '').toLowerCase().includes(q));
    });

  function refresh() {
    menu.querySelectorAll('button').forEach(button => {
      const { min = 0, max = Infinity } = actions[button.dataset.a];
      button.disabled = selected.size < min || selected.size > max;
    });
    const list = visible();
    checkAll.checked = selected.size > 0 && selected.size === list.length;
    onRowSelect?.([...selected].map(i => rows[i]));
  }

  function draw() {
    selected.clear();
    const list = visible();
    tbody.innerHTML = list.map(({ row, i }) => `
      <tr class="${isRowInactive(row) ? 'inactive' : ''}" data-i="${i}">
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

  filterBtn.addEventListener('click', () => {
    filterRow.hidden = !filterRow.hidden;
    filterBtn.classList.toggle('active', !filterRow.hidden);
    if (!filterRow.hidden) filterInput.focus();
  });
  filterInput.addEventListener('input', () => {
    filterText = filterInput.value.trim();
    draw();
  });

  node.addEventListener('change', e => {
    if (e.target === checkAll) {
      tbody.querySelectorAll('tr[data-i]').forEach(tr => mark(tr, checkAll.checked));
      refresh();
    } else if (e.target.classList.contains('hide-inactive')) {
      onToggleInactive?.(e.target.checked);
      draw();
    } else if (e.target.closest('tr[data-i]')) {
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
export function openModal({ title, bodyHtml, primaryBtnText = 'ЗБЕРЕГТИ', onPrimaryClick, wide = false }) {
  closeModals();
  const overlay = el('overlay', `
    <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <div class="modal-head">${escapeHtml(title)}</div>
      <div class="modal-body">${bodyHtml}</div>
      <div class="modal-foot">
        <button type="button" class="btn primary">${escapeHtml(primaryBtnText)}</button>
        <button type="button" class="btn secondary" data-close-modal>ВІДМІНИТИ</button>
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

  // Надійне делегування закриття по всьому overlay
  overlay.addEventListener('click', e => {
    const closeBtn = e.target.closest('[data-close-modal], .modal-foot .secondary');
    if (closeBtn) {
      e.preventDefault();
      e.stopPropagation();
      overlay.remove();
    }
  });

  document.body.append(overlay);
  overlay.querySelector('input, select, button')?.focus();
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

async function logCardAudit(actionType, recordId, newValue) {
  try {
    await insertRow('audit_logs', {
      module_name: 'physical_persons',
      record_id: String(recordId),
      action_type: actionType,
      new_value: newValue,
      user_full_name: 'Ісіков Ярослав Андрійович',
      kep_signature_used: false
    });
  } catch {
    // Журнал аудиту не блокує основну операцію
  }
}

/** Автономне модальне вікно додавання/редагування пільги з перевіркою дублікатів */
async function openCardPrivilegeModal({ person, priv = null, categories = [], onDone }) {
  if (!categories.length) {
    const { data } = await supabase.from('ref_project_categories').select('*').order('code');
    categories = data || [];
  }
  const catOptions = categories.map(c =>
    `<option value="${escapeHtml(c.code)}" ${Number(priv?.category_code) === Number(c.code) ? 'selected' : ''}>${escapeHtml(c.code)} — ${escapeHtml(c.short_name)}</option>`).join('');

  const fullName = [person.last_name, person.first_name, person.middle_name].filter(Boolean).join(' ');
  openModal({
    title: priv ? `Редагувати пільгу (ID: ${priv.id}) — ${fullName}` : `Додати / підтвердити пільгову категорію — ${fullName}`,
    primaryBtnText: priv ? 'ЗБЕРЕГТИ' : 'ПІДТВЕРДИТИ',
    bodyHtml: `
      <label class="field">Пільгова категорія (1–9 за п. 4 Постанови № 1628) *
        <select name="category_code">${catOptions}</select>
      </label>
      <label class="field">Назва підтвердного документа *<input name="confirm_doc_name" value="${escapeHtml(priv?.confirm_doc_name || '')}" placeholder="Довідка / Посвідчення"></label>
      <label class="field">Номер підтвердного документа *<input name="confirm_doc_number" value="${escapeHtml(priv?.confirm_doc_number || '')}"></label>
      <label class="checkbox-inline"><input type="checkbox" name="is_confirmed" ${(priv ? priv.is_confirmed : true) ? 'checked' : ''}> Підтверджено документально</label>
      <p class="error"></p>
    `,
    async onPrimaryClick(m) {
      const category_code = Number(m.querySelector('[name="category_code"]').value);
      const confirm_doc_name = m.querySelector('[name="confirm_doc_name"]').value.trim();
      const confirm_doc_number = m.querySelector('[name="confirm_doc_number"]').value.trim();
      const is_confirmed = m.querySelector('[name="is_confirmed"]').checked;
      const errEl = m.querySelector('.error');

      if (!confirm_doc_name || !confirm_doc_number) {
        errEl.textContent = 'Вкажіть назву та номер підтвердного документа.';
        return false;
      }

      const { data: existing } = await supabase
        .from('privileged_categories')
        .select('id')
        .eq('person_id', person.id)
        .eq('category_code', category_code);

      const isDuplicate = (existing || []).some(e => !priv || Number(e.id) !== Number(priv.id));
      if (isDuplicate) {
        errEl.textContent = `У цієї фізичної особи вже зареєстровано категорію № ${category_code}. За потреби відредагуйте існуючий запис.`;
        return false;
      }

      if (priv) {
        await updateRow('privileged_categories', priv.id, {
          category_code, confirm_doc_name, confirm_doc_number, is_confirmed
        });
        await logCardAudit('UPDATE_PRIVILEGE', priv.id, `Оновлено пільгову категорію код ${category_code} для особи ID ${person.id}`);
      } else {
        await insertRow('privileged_categories', {
          person_id: person.id, category_code, confirm_doc_name, confirm_doc_number, is_confirmed
        });
        await logCardAudit('ADD_PRIVILEGE', person.id, `Додано пільгову категорію код ${category_code}`);
      }
      if (onDone) await onDone();
    }
  });
}

/**
 * Універсальна «Картка фізичної особи» (Базовий компонент для всіх модулів).
 * Має вбудовану автономну реалізацію всіх дій, а callbacks використовує як додатковий хук.
 */
export async function openPersonCardModal(personId, callbacks = {}) {
  const [{ data: person, error: pErr }, { data: privs }, { data: apps }, { data: students }, { data: categories }] = await Promise.all([
    supabase.from('physical_persons').select('*').eq('id', personId).single(),
    supabase.from('privileged_categories').select('*, ref_project_categories(code, short_name, full_description)').eq('person_id', personId).order('category_code'),
    supabase.from('applications').select('*, study_plans(plan_name)').eq('person_id', personId).order('id', { ascending: false }),
    supabase.from('students_pv').select('*, study_plans(plan_name)').eq('person_id', personId),
    supabase.from('ref_project_categories').select('*').order('code')
  ]);

  if (pErr || !person) {
    alert(`Не вдалося завантажити картку особи ID ${personId}: ${pErr?.message || 'Запис не знайдено'}`);
    return;
  }

  const rnokppBadge = person.rnokpp_refusal
    ? '<span class="badge-pending">[ВІДМОВА ВІД РНОКПП]</span>'
    : person.rnokpp_status === 'ВАЛІДНИЙ'
      ? '<span class="badge-valid">[ВАЛІДНИЙ]</span>'
      : person.rnokpp_status === 'НЕ ВАЛІДНИЙ'
        ? '<span class="badge-invalid">[НЕ ВАЛІДНИЙ]</span>'
        : '<span class="badge-pending">[НЕ ПЕРЕВІРЯВСЯ]</span>';

  const fullNameUkr = [person.last_name, person.first_name, person.middle_name].filter(Boolean).join(' ');
  const fullNameEng = [person.last_name_en, person.first_name_en].filter(Boolean).join(' ') || '—';

  const privRows = (privs || []).map(p => `
    <tr>
      <td>${escapeHtml(p.ref_project_categories?.code || p.category_code || '—')}</td>
      <td>${escapeHtml(p.ref_project_categories?.short_name || p.ref_project_categories?.full_description || p.confirm_doc_name || '—')}</td>
      <td>${escapeHtml(p.confirm_doc_number || '—')}</td>
      <td>${p.is_confirmed ? '<span class="badge-valid">✓ Підтверджено</span>' : '– Не підтверджено'}</td>
      <td style="white-space:nowrap;">
        <button type="button" class="btn small secondary btn-priv-edit" data-priv-id="${escapeHtml(p.id)}">РЕД.</button>
        <button type="button" class="btn small secondary btn-priv-toggle" data-priv-id="${escapeHtml(p.id)}">${p.is_confirmed ? 'ЗНЯТИ' : 'ПІДТВ.'}</button>
        <button type="button" class="btn small secondary btn-priv-del" data-priv-id="${escapeHtml(p.id)}">ВИД.</button>
      </td>
    </tr>`).join('') || '<tr><td colspan="5">Пільгові категорії відсутні</td></tr>';

  const appRows = (apps || []).map(a => `
    <tr>
      <td>${escapeHtml(a.id)}</td>
      <td>${escapeHtml(a.study_plans?.plan_name || a.study_plan_id || '—')}</td>
      <td>${escapeHtml(a.funding_source || '—')} / ${escapeHtml(a.study_form || '—')}</td>
      <td>${escapeHtml(a.enrollment_wave || '—')}</td>
      <td>${escapeHtml(a.status || '—')}</td>
    </tr>`).join('') || '<tr><td colspan="5">Заяви на вступ відсутні</td></tr>';

  const studentRows = (students || []).map(s => `
    <tr>
      <td>${escapeHtml(s.id)}</td>
      <td>${escapeHtml(s.group_code || '—')}</td>
      <td>${escapeHtml(s.study_plans?.plan_name || s.study_plan_id || '—')}</td>
      <td>${escapeHtml(s.study_start_date || '—')} — ${escapeHtml(s.planned_end_date || '—')}</td>
      <td>${escapeHtml(s.status || 'Навчається')}</td>
    </tr>`).join('') || '<tr><td colspan="5">Картки навчання слухача ПВ відсутні</td></tr>';

  const modal = openModal({
    title: `Картка фізичної особи (ID: ${person.id})`,
    primaryBtnText: 'ЗАКРИТИ',
    wide: true,
    bodyHtml: `
      <div class="inline-actions">
        <button type="button" class="btn small" data-action="edit">Редагувати дані</button>
        <button type="button" class="btn small secondary" data-action="validate">Перевірити РНОКПП</button>
        <button type="button" class="btn small secondary" data-action="privilege">Додати пільгову категорію</button>
      </div>
      <div class="card-section">
        <div class="card-section-title">1. Персональні дані</div>
        <div class="card-section-body">
          <table class="kv-table">
            <tr><th>ПІБ (українською)</th><td><b>${escapeHtml(fullNameUkr)}</b></td></tr>
            <tr><th>ПІБ (англійською)</th><td>${escapeHtml(fullNameEng)}</td></tr>
            <tr><th>Дата народження</th><td>${escapeHtml(person.birth_date || '—')}</td></tr>
            <tr><th>Стать</th><td>${escapeHtml(person.gender || '—')}</td></tr>
            <tr><th>Громадянство</th><td>${escapeHtml(person.citizenship || 'Україна')}</td></tr>
            <tr><th>Контактний телефон</th><td>${escapeHtml(person.phone || '—')}</td></tr>
          </table>
        </div>
      </div>
      <div class="card-section">
        <div class="card-section-title">2. Ідентифікатори</div>
        <div class="card-section-body">
          <table class="kv-table">
            <tr><th>РНОКПП (ІПН)</th><td>${escapeHtml(person.rnokpp || '—')} ${rnokppBadge}</td></tr>
            <tr><th>Відмітка про відмову від РНОКПП</th><td>${person.rnokpp_refusal ? 'Так' : 'Ні'}</td></tr>
            <tr><th>УНЗР</th><td>${escapeHtml(person.unzr || '—')}</td></tr>
          </table>
        </div>
      </div>
      <div class="card-section">
        <div class="card-section-title">3. Документи особи</div>
        <div class="card-section-body">
          <table class="kv-table">
            <tr><th>Паспорт / ID-картка</th><td>${escapeHtml(person.id_doc_type || 'Паспорт')} ${escapeHtml(person.id_doc_series || '')} ${escapeHtml(person.id_doc_number || '—')} (видано: ${escapeHtml(person.id_doc_issue_date || '—')}, ${escapeHtml(person.id_doc_issued_by || '—')})</td></tr>
            <tr><th>Документ про освіту / довідка</th><td>${escapeHtml(person.edu_doc_type || '—')} ${escapeHtml(person.edu_doc_number || '—')}</td></tr>
          </table>
        </div>
      </div>
      <div class="card-section">
        <div class="card-section-title">4. Підтверджені пільгові категорії (коди 1–9 за п. 4 Постанови № 1628)</div>
        <div class="card-section-body">
          <table><thead><tr><th>Код</th><th>Категорія</th><th>Номер документа</th><th>Статус</th><th>Дії</th></tr></thead><tbody>${privRows}</tbody></table>
        </div>
      </div>
      <div class="card-section">
        <div class="card-section-title">5. Історія заяв на вступ</div>
        <div class="card-section-body">
          <table><thead><tr><th>ID</th><th>Освітня програма</th><th>Фінансування / Форма</th><th>Хвиля</th><th>Статус</th></tr></thead><tbody>${appRows}</tbody></table>
        </div>
      </div>
      <div class="card-section">
        <div class="card-section-title">6. Активні картки навчання слухача ПВ</div>
        <div class="card-section-body">
          <table><thead><tr><th>ID</th><th>Група</th><th>Освітня програма</th><th>Період</th><th>Статус</th></tr></thead><tbody>${studentRows}</tbody></table>
        </div>
      </div>
    `
  });

  const refreshAndNotify = async () => {
    if (callbacks.onRefresh) await callbacks.onRefresh();
    await openPersonCardModal(person.id, callbacks);
  };

  modal.querySelector('[data-action="edit"]').addEventListener('click', async () => {
    modal.remove();
    if (callbacks.onEdit) {
      callbacks.onEdit(person);
      return;
    }
    const { openPersonFormModal } = await import('./module-persons.js');
    openPersonFormModal({
      row: person,
      categories: categories || [],
      onSaved: async () => { await refreshAndNotify(); }
    });
  });

  modal.querySelector('[data-action="validate"]').addEventListener('click', async () => {
    if (callbacks.onValidateRnokpp) {
      await callbacks.onValidateRnokpp(person);
      await openPersonCardModal(person.id, callbacks);
      return;
    }
    if (person.rnokpp_refusal || !person.rnokpp) {
      alert('У особи відсутній РНОКПП або стоїть відмітка про відмову.');
      return;
    }
    const status = isValidRnokppCode(person.rnokpp) ? 'ВАЛІДНИЙ' : 'НЕ ВАЛІДНИЙ';
    await updateRow('physical_persons', person.id, { rnokpp_status: status });
    await logCardAudit('CHECK_RNOKPP', person.id, `ДРФО перевірка РНОКПП ${person.rnokpp}: ${status}`);
    await refreshAndNotify();
  });

  modal.querySelector('[data-action="privilege"]').addEventListener('click', () => {
    modal.remove();
    if (callbacks.onAddPrivilege) {
      callbacks.onAddPrivilege(person);
      return;
    }
    openCardPrivilegeModal({
      person,
      categories: categories || [],
      onDone: async () => { await refreshAndNotify(); }
    });
  });

  modal.querySelectorAll('.btn-priv-edit').forEach(btn => {
    btn.addEventListener('click', () => {
      const priv = (privs || []).find(x => String(x.id) === btn.dataset.privId);
      if (!priv) return;
      modal.remove();
      openCardPrivilegeModal({
        person,
        priv,
        categories: categories || [],
        onDone: async () => { await refreshAndNotify(); }
      });
    });
  });

  modal.querySelectorAll('.btn-priv-toggle').forEach(btn => {
    btn.addEventListener('click', async () => {
      const priv = (privs || []).find(x => String(x.id) === btn.dataset.privId);
      if (!priv) return;
      const next = !priv.is_confirmed;
      await updateRow('privileged_categories', priv.id, { is_confirmed: next });
      await logCardAudit('TOGGLE_PRIVILEGE', priv.id, `Статус підтвердження пільги ID ${priv.id} змінено на ${next ? 'Підтверджено' : 'Не підтверджено'}`);
      await refreshAndNotify();
    });
  });

  modal.querySelectorAll('.btn-priv-del').forEach(btn => {
    btn.addEventListener('click', () => {
      const priv = (privs || []).find(x => String(x.id) === btn.dataset.privId);
      if (!priv) return;
      openModal({
        title: 'Видалення пільгової категорії',
        primaryBtnText: 'ВИДАЛИТИ',
        bodyHtml: `<p>Ви дійсно бажаєте видалити пільгову категорію <b>код ${escapeHtml(priv.category_code)}</b> (${escapeHtml(priv.confirm_doc_number || '')})?</p>`,
        async onPrimaryClick() {
          await deleteRow('privileged_categories', priv.id);
          await logCardAudit('DELETE_PRIVILEGE', priv.id, `Видалено пільгову категорію код ${priv.category_code} для особи ID ${person.id}`);
          await refreshAndNotify();
        }
      });
    });
  });
}

/** Глобальний делегат кліку на посилання ПІБ особи у будь-якій таблиці */
export function bindPersonLinks(container, callbacks = {}) {
  container.addEventListener('click', e => {
    const link = e.target.closest('.person-link[data-person-id]');
    if (!link) return;
    e.preventDefault();
    openPersonCardModal(link.dataset.personId, callbacks);
  });
}
