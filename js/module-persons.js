import { supabase, insertRow, updateRow } from './supabase-client.js';
import { escapeHtml, renderEdeboTable, openModal, openKepModal, bindPersonLinks, openPersonCardModal } from './ui-components.js';

const TRANSLIT_MAP = {
  'а':'a','б':'b','в':'v','г':'h','ґ':'g','д':'d','е':'e','є':'ie','ж':'zh','з':'z','и':'y','і':'i','ї':'i','й':'i',
  'к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f','х':'kh','ц':'ts','ч':'ch',
  'ш':'sh','щ':'shch','ь':'','ю':'iu','я':'ia','’':'','\'':''
};

function transliterateUa(text) {
  return String(text || '').trim().toLowerCase().split('').map((ch, idx) => {
    if (idx === 0) {
      if (ch === 'є') return 'ye';
      if (ch === 'ї') return 'yi';
      if (ch === 'й') return 'y';
      if (ch === 'ю') return 'yu';
      if (ch === 'я') return 'ya';
    }
    return TRANSLIT_MAP[ch] ?? ch;
  }).join('').replace(/^\w/, c => c.toUpperCase());
}

/** Алгоритмічна перевірка контрольної цифри РНОКПП (ДРФО) */
function isValidRnokpp(code) {
  if (!/^\d{10}$/.test(code)) return false;
  const weights = [-1, 5, 7, 9, 4, 6, 10, 5, 7];
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(code[i]) * weights[i];
  const control = ((sum % 11) + 11) % 11 % 10;
  return control === Number(code[9]);
}

function getFullName(p) {
  return [p.last_name, p.first_name, p.middle_name].filter(Boolean).join(' ');
}

export async function renderPersonsModule(workspace, route) {
  const onlyPrivileged = route === 'privileged';
  const pageTitle = onlyPrivileged
    ? 'Особи з пільговими категоріями (1–9)'
    : 'Реєстр фізичних осіб';

  let persons = [];
  let categories = [];
  let privMap = new Map();
  let searchQuery = '';
  let hideInactive = true;

  async function loadData() {
    const [{ data: pData, error: pErr }, { data: cData }, { data: prData }] = await Promise.all([
      supabase.from('physical_persons').select('*').order('id', { ascending: false }),
      supabase.from('ref_project_categories').select('*').order('code'),
      supabase.from('privileged_categories').select('*, ref_project_categories(code, name)')
    ]);
    if (pErr) throw pErr;
    persons = pData || [];
    categories = cData || [];
    privMap = new Map();
    for (const pr of (prData || [])) {
      if (!privMap.has(pr.person_id)) privMap.set(pr.person_id, []);
      privMap.get(pr.person_id).push(pr);
    }
  }

  async function logAudit(action, entityId, details) {
    try {
      await insertRow('audit_logs', {
        actor: 'Ісіков Ярослав Андрійович',
        action,
        entity_type: 'physical_persons',
        entity_id: String(entityId),
        details,
        created_at: new Date().toISOString()
      });
    } catch {
      // Журнал аудиту не блокує основну операцію
    }
  }

  function openAddEditModal(row = null) {
    const catOptions = categories.map(c =>
      `<option value="${escapeHtml(c.id)}">${escapeHtml(c.code)} — ${escapeHtml(c.name)}</option>`).join('');

    const modal = openModal({
      title: row ? `Редагувати картку ФО (ID: ${row.id})` : 'Додати особу (Розділ 6 ЄДЕБО)',
      primaryBtnText: 'ЗБЕРЕГТИ',
      wide: true,
      bodyHtml: `
        <div class="card-section">
          <div class="card-section-title">1. ПІБ (українською та англійською)</div>
          <div class="card-section-body">
            <div class="form-grid-3">
              <label class="field">Прізвище (укр) *<input name="last_name" value="${escapeHtml(row?.last_name)}"></label>
              <label class="field">Ім'я (укр) *<input name="first_name" value="${escapeHtml(row?.first_name)}"></label>
              <label class="field">По батькові<input name="middle_name" value="${escapeHtml(row?.middle_name)}"></label>
            </div>
            <div class="form-grid-3">
              <label class="field">Прізвище (англ)<input name="last_name_en" value="${escapeHtml(row?.last_name_en)}"></label>
              <label class="field">Ім'я (англ)<input name="first_name_en" value="${escapeHtml(row?.first_name_en)}"></label>
              <div style="display:flex;align-items:flex-end;padding-bottom:12px;">
                <button type="button" class="btn small secondary" id="btn-translit">ТРАНСЛІТЕРУВАТИ</button>
              </div>
            </div>
          </div>
        </div>
        <div class="card-section">
          <div class="card-section-title">2. Основні персональні дані</div>
          <div class="card-section-body form-grid-3">
            <label class="field">Дата народження *<input type="date" name="birth_date" value="${escapeHtml(row?.birth_date)}"></label>
            <label class="field">Стать
              <select name="gender">
                <option value="Чоловіча" ${row?.gender === 'Чоловіча' ? 'selected' : ''}>Чоловіча</option>
                <option value="Жіноча" ${row?.gender === 'Жіноча' ? 'selected' : ''}>Жіноча</option>
              </select>
            </label>
            <label class="field">Громадянство<input name="citizenship" value="${escapeHtml(row?.citizenship || 'Україна')}"></label>
            <label class="field">Телефон<input name="phone" value="${escapeHtml(row?.phone)}" placeholder="+380..."></label>
          </div>
        </div>
        <div class="card-section">
          <div class="card-section-title">3. Ідентифікатори</div>
          <div class="card-section-body form-grid-3">
            <label class="field">РНОКПП (10 цифр)<input name="rnokpp" maxlength="10" value="${escapeHtml(row?.rnokpp)}"></label>
            <label class="field">УНЗР<input name="unzr" value="${escapeHtml(row?.unzr)}" placeholder="РРРРММДД-ХХХХХ"></label>
            <div style="display:flex;flex-direction:column;justify-content:center;">
              <label class="checkbox-inline"><input type="checkbox" name="rnokpp_refusal" ${row?.rnokpp_refusal ? 'checked' : ''}> Відмова від РНОКПП</label>
              <button type="button" class="btn small secondary" id="btn-check-rnokpp">ПЕРЕВІРИТИ РНОКПП</button>
            </div>
          </div>
        </div>
        <div class="card-section">
          <div class="card-section-title">4. Документи особи</div>
          <div class="card-section-body form-grid-3">
            <label class="field">Тип документа
              <select name="doc_type">
                <option value="ID-картка" ${row?.doc_type === 'ID-картка' ? 'selected' : ''}>ID-картка</option>
                <option value="Паспорт-книжечка" ${row?.doc_type === 'Паспорт-книжечка' ? 'selected' : ''}>Паспорт-книжечка</option>
                <option value="Свідоцтво про народження" ${row?.doc_type === 'Свідоцтво про народження' ? 'selected' : ''}>Свідоцтво про народження</option>
              </select>
            </label>
            <label class="field">Серія<input name="doc_series" value="${escapeHtml(row?.doc_series)}"></label>
            <label class="field">Номер документа *<input name="doc_number" value="${escapeHtml(row?.doc_number)}"></label>
            <label class="field">Дата видачі<input type="date" name="doc_issue_date" value="${escapeHtml(row?.doc_issue_date)}"></label>
            <label class="field">Орган видачі<input name="doc_issuer" value="${escapeHtml(row?.doc_issuer)}"></label>
            <label class="field">Док. про освіту / довідка<input name="edu_doc_number" value="${escapeHtml(row?.edu_doc_number)}"></label>
          </div>
        </div>
        ${!row ? `
        <div class="card-section">
          <div class="card-section-title">5. Прив'язка пільгової категорії (необов'язково)</div>
          <div class="card-section-body form-grid">
            <label class="field">Категорія (1–9 за п. 4 Постанови № 1628)
              <select name="priv_category_id">
                <option value="">— без пільги —</option>
                ${catOptions}
              </select>
            </label>
            <label class="field">Номер підтвердного документа<input name="priv_doc_number"></label>
          </div>
        </div>` : ''}
        <p class="error" id="person-form-error"></p>
      `,
      async onPrimaryClick(m) {
        const val = name => m.querySelector(`[name="${name}"]`)?.value.trim() || '';
        const errEl = m.querySelector('#person-form-error');
        const last_name = val('last_name');
        const first_name = val('first_name');
        const birth_date = val('birth_date');
        const doc_number = val('doc_number');
        const rnokpp = val('rnokpp');
        const rnokpp_refusal = m.querySelector('[name="rnokpp_refusal"]').checked;

        if (!last_name || !first_name || !birth_date || !doc_number) {
          errEl.textContent = 'Заповніть обов’язкові поля: Прізвище, Ім’я, Дата народження, Номер документа.';
          return false;
        }
        const payload = {
          last_name, first_name, middle_name: val('middle_name') || null,
          last_name_en: val('last_name_en') || null, first_name_en: val('first_name_en') || null,
          birth_date, gender: val('gender'), citizenship: val('citizenship') || 'Україна',
          phone: val('phone') || null, rnokpp: rnokpp_refusal ? null : (rnokpp || null),
          rnokpp_refusal, unzr: val('unzr') || null,
          rnokpp_valid: (!rnokpp_refusal && rnokpp) ? isValidRnokpp(rnokpp) : null,
          doc_type: val('doc_type'), doc_series: val('doc_series') || null, doc_number,
          doc_issue_date: val('doc_issue_date') || null, doc_issuer: val('doc_issuer') || null,
          edu_doc_number: val('edu_doc_number') || null, active: row ? row.active : true
        };

        if (row) {
          await updateRow('physical_persons', row.id, payload);
          await logAudit('UPDATE_PERSON', row.id, `Оновлено картку ФО: ${last_name} ${first_name}`);
        } else {
          const created = await insertRow('physical_persons', payload);
          const privCatId = val('priv_category_id');
          if (privCatId) {
            await insertRow('privileged_categories', {
              person_id: created.id,
              category_id: Number(privCatId),
              doc_number: val('priv_doc_number') || null,
              is_confirmed: true
            });
          }
          await logAudit('CREATE_PERSON', created.id, `Створено картку ФО: ${last_name} ${first_name}`);
        }
        await loadData();
        draw();
      }
    });

    modal.querySelector('#btn-translit').addEventListener('click', () => {
      modal.querySelector('[name="last_name_en"]').value = transliterateUa(modal.querySelector('[name="last_name"]').value);
      modal.querySelector('[name="first_name_en"]').value = transliterateUa(modal.querySelector('[name="first_name"]').value);
    });
    modal.querySelector('#btn-check-rnokpp').addEventListener('click', () => {
      const code = modal.querySelector('[name="rnokpp"]').value.trim();
      const errEl = modal.querySelector('#person-form-error');
      if (isValidRnokpp(code)) {
        errEl.style.color = '#00796b';
        errEl.textContent = `РНОКПП ${code} — [ВАЛІДНИЙ] (контрольна цифра вірна).`;
      } else {
        errEl.style.color = '#d32f2f';
        errEl.textContent = `РНОКПП ${code || '(порожній)'} — [НЕ ВАЛІДНИЙ].`;
      }
    });
  }

  async function validateRnokppAction(person) {
    if (person.rnokpp_refusal || !person.rnokpp) {
      alert('У особи відсутній РНОКПП або стоїть відмітка про відмову.');
      return;
    }
    const valid = isValidRnokpp(person.rnokpp);
    await updateRow('physical_persons', person.id, { rnokpp_valid: valid });
    await logAudit('CHECK_RNOKPP', person.id, `ДРФО перевірка РНОКПП ${person.rnokpp}: ${valid ? 'ВАЛІДНИЙ' : 'НЕ ВАЛІДНИЙ'}`);
    await loadData();
    draw();
  }

  function openAddPrivilegeModal(person) {
    const catOptions = categories.map(c =>
      `<option value="${escapeHtml(c.id)}">${escapeHtml(c.code)} — ${escapeHtml(c.name)}</option>`).join('');
    openModal({
      title: `Додати / підтвердити пільгову категорію — ${getFullName(person)}`,
      primaryBtnText: 'ПІДТВЕРДИТИ',
      bodyHtml: `
        <label class="field">Пільгова категорія (1–9 за п. 4 Постанови № 1628) *
          <select name="category_id">${catOptions}</select>
        </label>
        <label class="field">Номер підтвердного документа *<input name="doc_number"></label>
        <label class="checkbox-inline"><input type="checkbox" name="is_confirmed" checked> Підтверджено документально</label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const category_id = m.querySelector('[name="category_id"]').value;
        const doc_number = m.querySelector('[name="doc_number"]').value.trim();
        const is_confirmed = m.querySelector('[name="is_confirmed"]').checked;
        if (!doc_number) {
          m.querySelector('.error').textContent = 'Вкажіть номер підтвердного документа.';
          return false;
        }
        await insertRow('privileged_categories', { person_id: person.id, category_id: Number(category_id), doc_number, is_confirmed });
        await logAudit('ADD_PRIVILEGE', person.id, `Додано пільгову категорію ID ${category_id}`);
        await loadData();
        draw();
      }
    });
  }

  function openChangeNameKepModal(person) {
    openModal({
      title: `Зміна ПІБ (з КЕП) — ID: ${person.id}`,
      primaryBtnText: 'ПІДПИСАТИ КЕП ТА ЗБЕРЕГТИ',
      bodyHtml: `
        <div class="info-note">Поточний ПІБ: <b>${escapeHtml(getFullName(person))}</b></div>
        <label class="field">Нове прізвище *<input name="last_name" value="${escapeHtml(person.last_name)}"></label>
        <label class="field">Нове ім'я *<input name="first_name" value="${escapeHtml(person.first_name)}"></label>
        <label class="field">Нове по батькові<input name="middle_name" value="${escapeHtml(person.middle_name)}"></label>
        <label class="field">Підстава (документ) *<input name="reason" placeholder="Свідоцтво про зміну імені / шлюб"></label>
        <p class="error"></p>
      `,
      onPrimaryClick(m) {
        const last_name = m.querySelector('[name="last_name"]').value.trim();
        const first_name = m.querySelector('[name="first_name"]').value.trim();
        const middle_name = m.querySelector('[name="middle_name"]').value.trim() || null;
        const reason = m.querySelector('[name="reason"]').value.trim();
        if (!last_name || !first_name || !reason) {
          m.querySelector('.error').textContent = 'Заповніть прізвище, ім’я та підставу зміни.';
          return false;
        }
        openKepModal(async signature => {
          await updateRow('physical_persons', person.id, { last_name, first_name, middle_name });
          await logAudit('CHANGE_NAME_KEP', person.id, `Зміна ПІБ на ${last_name} ${first_name}. Підстава: ${reason}. КЕП: ${signature.provider}`);
          await loadData();
          draw();
        });
        return true;
      }
    });
  }

  const cardCallbacks = {
    onEdit: openAddEditModal,
    onValidateRnokpp: validateRnokppAction,
    onAddPrivilege: openAddPrivilegeModal
  };

  function draw() {
    const q = searchQuery.trim().toLowerCase();
    const filtered = persons.filter(p => {
      if (onlyPrivileged && !privMap.has(p.id)) return false;
      if (!q) return true;
      const hay = `${p.id} ${getFullName(p)} ${p.rnokpp || ''} ${p.doc_number || ''}`.toLowerCase();
      return hay.includes(q);
    });

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const searchBar = document.createElement('div');
    searchBar.className = 'search-bar';
    searchBar.innerHTML = `
      <span>Пошук:</span>
      <input type="text" id="person-search" placeholder="ПІБ, РНОКПП, ID особи або номер документа..." value="${escapeHtml(searchQuery)}">
      <button type="button" class="btn small secondary" id="btn-clear-search">ОЧИСТИТИ</button>
    `;

    const table = renderEdeboTable({
      title: pageTitle,
      columns: [
        { key: 'id', label: 'ID' },
        { key: 'full_name', label: 'ПІБ особи', render: r =>
          `<button type="button" class="person-link" data-person-id="${escapeHtml(r.id)}">${escapeHtml(getFullName(r))}</button>` },
        { key: 'birth_date', label: 'Дата нар.' },
        { key: 'rnokpp', label: 'РНОКПП', render: r => {
          if (r.rnokpp_refusal) return 'Відмова';
          const badge = r.rnokpp_valid === true ? ' <span class="badge-valid">[ВАЛ]</span>'
            : r.rnokpp_valid === false ? ' <span class="badge-invalid">[НЕВАЛ]</span>' : '';
          return escapeHtml(r.rnokpp || '—') + badge;
        }},
        { key: 'doc_number', label: 'Документ', render: r => escapeHtml(`${r.doc_series || ''} ${r.doc_number || ''}`.trim()) },
        { key: 'privileges', label: 'Пільги (1–9)', render: r => {
          const list = privMap.get(r.id) || [];
          return list.length ? escapeHtml(list.map(x => x.ref_project_categories?.code || x.category_id).join(', ')) : '—';
        }},
        { key: 'phone', label: 'Телефон' }
      ],
      rows: filtered,
      hideInactive,
      onToggleInactive: v => { hideInactive = v; draw(); },
      actions: [
        { label: 'Додати особу', onClick: () => openAddEditModal() },
        { label: 'Редагувати картку ФО', min: 1, max: 1, onClick: ([r]) => openAddEditModal(r) },
        { label: 'Перевірити код РНОКПП (ДРФО)', min: 1, max: 1, onClick: ([r]) => validateRnokppAction(r) },
        { label: 'Додати / підтвердити пільгову категорію', min: 1, max: 1, onClick: ([r]) => openAddPrivilegeModal(r) },
        { label: 'Зміна ПІБ (з КЕП)', min: 1, max: 1, onClick: ([r]) => openChangeNameKepModal(r) }
      ]
    });

    workspace.replaceChildren(titleEl, searchBar, table);
    bindPersonLinks(workspace, cardCallbacks);

    const input = searchBar.querySelector('#person-search');
    input.addEventListener('input', e => {
      searchQuery = e.target.value;
      const pos = input.selectionStart;
      draw();
      const next = workspace.querySelector('#person-search');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    });
    searchBar.querySelector('#btn-clear-search').addEventListener('click', () => {
      searchQuery = '';
      draw();
    });
  }

  await loadData();
  draw();
}
