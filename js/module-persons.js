import { supabase, insertRow, updateRow, deleteRow } from './supabase-client.js';
import { escapeHtml, renderEdeboTable, openModal, openKepModal, bindPersonLinks, isValidRnokppCode } from './ui-components.js';

const TRANSLIT_MAP = {
  'а':'a','б':'b','в':'v','г':'h','ґ':'g','д':'d','е':'e','є':'ie','ж':'zh','з':'z','и':'y','і':'i','ї':'i','й':'i',
  'к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f','х':'kh','ц':'ts','ч':'ch',
  'ш':'sh','щ':'shch','ь':'','ю':'iu','я':'ia','’':'','\'':''
};

const DEFAULT_EDU_DOC_TYPES = [
  'Свідоцтво про здобуття повної загальної середньої освіти (з 2019)',
  'Атестат про повну загальну середню освіту (до 2019)',
  'Довідка закладу освіти (останній рік навчання)',
  'Диплом кваліфікованого робітника',
  'Диплом фахового молодшого бакалавра / молодшого спеціаліста'
];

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

function getFullName(p) {
  return [p?.last_name, p?.first_name, p?.middle_name].filter(Boolean).join(' ');
}

async function logPersonAudit(actionType, recordId, newValue, kepUsed = false) {
  try {
    await insertRow('audit_logs', {
      module_name: 'physical_persons',
      record_id: String(recordId),
      action_type: actionType,
      new_value: newValue,
      user_full_name: 'Ісіков Ярослав Андрійович',
      kep_signature_used: kepUsed
    });
  } catch {
    // Журнал аудиту не блокує основну операцію
  }
}

/**
 * Універсальне модальне вікно створення / редагування фізичної особи.
 * Використовується як у модулі «Фізичні особи», так і безшовно з форми заяви та Картки ФО.
 */
export function openPersonFormModal({ row = null, categories = [], onSaved } = {}) {
  const catOptions = (categories || []).map(c =>
    `<option value="${escapeHtml(c.code)}">${escapeHtml(c.code)} — ${escapeHtml(c.short_name)}</option>`).join('');
  const eduTypeOptions = DEFAULT_EDU_DOC_TYPES.map(t =>
    `<option value="${escapeHtml(t)}" ${(row?.edu_doc_type || DEFAULT_EDU_DOC_TYPES[0]) === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('');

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
            <select name="id_doc_type">
              <option value="ID-картка" ${row?.id_doc_type === 'ID-картка' ? 'selected' : ''}>ID-картка</option>
              <option value="Паспорт-книжечка" ${row?.id_doc_type === 'Паспорт-книжечка' ? 'selected' : ''}>Паспорт-книжечка</option>
              <option value="Свідоцтво про народження" ${row?.id_doc_type === 'Свідоцтво про народження' ? 'selected' : ''}>Свідоцтво про народження</option>
            </select>
          </label>
          <label class="field">Серія<input name="id_doc_series" value="${escapeHtml(row?.id_doc_series)}"></label>
          <label class="field">Номер документа *<input name="id_doc_number" value="${escapeHtml(row?.id_doc_number)}"></label>
          <label class="field">Дата видачі<input type="date" name="id_doc_issue_date" value="${escapeHtml(row?.id_doc_issue_date)}"></label>
          <label class="field">Орган видачі<input name="id_doc_issued_by" value="${escapeHtml(row?.id_doc_issued_by)}"></label>
          <label class="field">Номер док. про освіту<input name="edu_doc_number" value="${escapeHtml(row?.edu_doc_number)}"></label>
        </div>
        <div class="card-section-body" style="padding-top:0;">
          <label class="field">Тип документа про освіту *
            <select name="edu_doc_type">${eduTypeOptions}</select>
          </label>
        </div>
      </div>
      ${!row ? `
      <div class="card-section">
        <div class="card-section-title">5. Прив'язка пільгової категорії (необов'язково)</div>
        <div class="card-section-body form-grid-3">
          <label class="field">Категорія (1–9 за п. 4 Постанови № 1628)
            <select name="priv_category_code">
              <option value="">— без пільги —</option>
              ${catOptions}
            </select>
          </label>
          <label class="field">Назва підтвердного документа<input name="priv_doc_name" placeholder="Довідка / Посвідчення"></label>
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
      const id_doc_number = val('id_doc_number');
      const edu_doc_type = val('edu_doc_type');
      const rnokpp = val('rnokpp');
      const rnokpp_refusal = m.querySelector('[name="rnokpp_refusal"]').checked;

      if (!last_name || !first_name || !birth_date || !id_doc_number || !edu_doc_type) {
        errEl.textContent = 'Заповніть обов’язкові поля: Прізвище, Ім’я, Дата народження, Номер документа, Тип документа про освіту.';
        return false;
      }
      const rnokpp_status = (!rnokpp_refusal && rnokpp)
        ? (isValidRnokppCode(rnokpp) ? 'ВАЛІДНИЙ' : 'НЕ ВАЛІДНИЙ')
        : 'НЕ ПЕРЕВІРЯВСЯ';

      const payload = {
        last_name, first_name, middle_name: val('middle_name') || null,
        last_name_en: val('last_name_en') || null, first_name_en: val('first_name_en') || null,
        birth_date, gender: val('gender'), citizenship: val('citizenship') || 'Україна',
        phone: val('phone') || null, rnokpp: rnokpp_refusal ? null : (rnokpp || null),
        rnokpp_refusal, unzr: val('unzr') || null,
        rnokpp_status,
        id_doc_type: val('id_doc_type'), id_doc_series: val('id_doc_series') || null, id_doc_number,
        id_doc_issue_date: val('id_doc_issue_date') || null, id_doc_issued_by: val('id_doc_issued_by') || null,
        edu_doc_type, edu_doc_number: val('edu_doc_number') || null,
        is_blocked: row ? Boolean(row.is_blocked) : false
      };

      let savedPerson = null;
      if (row) {
        savedPerson = await updateRow('physical_persons', row.id, payload);
        await logPersonAudit('UPDATE_PERSON', row.id, `Оновлено картку ФО: ${last_name} ${first_name}`);
      } else {
        savedPerson = await insertRow('physical_persons', payload);
        const privCatCode = val('priv_category_code');
        if (privCatCode) {
          await insertRow('privileged_categories', {
            person_id: savedPerson.id,
            category_code: Number(privCatCode),
            confirm_doc_name: val('priv_doc_name') || 'Підтвердний документ',
            confirm_doc_number: val('priv_doc_number') || null,
            is_confirmed: true
          });
        }
        await logPersonAudit('CREATE_PERSON', savedPerson.id, `Створено картку ФО: ${last_name} ${first_name}`);
      }

      if (onSaved) {
        await onSaved(savedPerson);
      }
    }
  });

  modal.querySelector('#btn-translit').addEventListener('click', () => {
    modal.querySelector('[name="last_name_en"]').value = transliterateUa(modal.querySelector('[name="last_name"]').value);
    modal.querySelector('[name="first_name_en"]').value = transliterateUa(modal.querySelector('[name="first_name"]').value);
  });
  modal.querySelector('#btn-check-rnokpp').addEventListener('click', () => {
    const code = modal.querySelector('[name="rnokpp"]').value.trim();
    const errEl = modal.querySelector('#person-form-error');
    if (isValidRnokppCode(code)) {
      errEl.style.color = '#00796b';
      errEl.textContent = `РНОКПП ${code} — [ВАЛІДНИЙ] (контрольна цифра вірна).`;
    } else {
      errEl.style.color = '#d32f2f';
      errEl.textContent = `РНОКПП ${code || '(порожній)'} — [НЕ ВАЛІДНИЙ].`;
    }
  });

  return modal;
}

export async function renderPersonsModule(workspace, route) {
  const onlyPrivileged = route === 'privileged';
  const pageTitle = onlyPrivileged
    ? 'Особи з пільговими категоріями (1–9)'
    : 'Реєстр фізичних осіб';

  let persons = [];
  let categories = [];
  let privList = [];
  let privMap = new Map();
  let searchQuery = '';
  let hideInactive = true;

  async function loadData() {
    const [{ data: pData, error: pErr }, { data: cData }, { data: prData }] = await Promise.all([
      supabase.from('physical_persons').select('*').order('id', { ascending: false }),
      supabase.from('ref_project_categories').select('*').order('code'),
      supabase.from('privileged_categories').select('*, ref_project_categories(code, short_name, full_description)').order('id', { ascending: false })
    ]);
    if (pErr) throw pErr;
    persons = pData || [];
    categories = cData || [];
    privList = prData || [];
    privMap = new Map();
    for (const pr of privList) {
      if (!privMap.has(pr.person_id)) privMap.set(pr.person_id, []);
      privMap.get(pr.person_id).push(pr);
    }
  }

  function openAddEditModal(row = null) {
    openPersonFormModal({
      row,
      categories,
      onSaved: async () => {
        await loadData();
        draw();
      }
    });
  }

  async function validateRnokppAction(person) {
    if (person.rnokpp_refusal || !person.rnokpp) {
      alert('У особи відсутній РНОКПП або стоїть відмітка про відмову.');
      return;
    }
    const status = isValidRnokppCode(person.rnokpp) ? 'ВАЛІДНИЙ' : 'НЕ ВАЛІДНИЙ';
    await updateRow('physical_persons', person.id, { rnokpp_status: status });
    await logPersonAudit('CHECK_RNOKPP', person.id, `ДРФО перевірка РНОКПП ${person.rnokpp}: ${status}`);
    await loadData();
    draw();
  }

  function openAddPrivilegeModal(person, existingPriv = null) {
    const catOptions = categories.map(c =>
      `<option value="${escapeHtml(c.code)}" ${Number(existingPriv?.category_code) === Number(c.code) ? 'selected' : ''}>${escapeHtml(c.code)} — ${escapeHtml(c.short_name)}</option>`).join('');
    openModal({
      title: existingPriv
        ? `Редагувати пільгу (ID: ${existingPriv.id}) — ${getFullName(person)}`
        : `Додати / підтвердити пільгову категорію — ${getFullName(person)}`,
      primaryBtnText: existingPriv ? 'ЗБЕРЕГТИ' : 'ПІДТВЕРДИТИ',
      bodyHtml: `
        <label class="field">Пільгова категорія (1–9 за п. 4 Постанови № 1628) *
          <select name="category_code">${catOptions}</select>
        </label>
        <label class="field">Назва підтвердного документа *<input name="confirm_doc_name" value="${escapeHtml(existingPriv?.confirm_doc_name || '')}" placeholder="Довідка / Посвідчення"></label>
        <label class="field">Номер підтвердного документа *<input name="confirm_doc_number" value="${escapeHtml(existingPriv?.confirm_doc_number || '')}"></label>
        <label class="checkbox-inline"><input type="checkbox" name="is_confirmed" ${(existingPriv ? existingPriv.is_confirmed : true) ? 'checked' : ''}> Підтверджено документально</label>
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

        // Захист від дублювання однакових пільгових категорій у цієї особи
        const duplicate = privList.some(pr =>
          Number(pr.person_id) === Number(person.id) &&
          Number(pr.category_code) === category_code &&
          (!existingPriv || Number(pr.id) !== Number(existingPriv.id))
        );
        if (duplicate) {
          errEl.textContent = `У цієї фізичної особи вже зареєстровано категорію № ${category_code}. За потреби відредагуйте існуючий запис.`;
          return false;
        }

        if (existingPriv) {
          await updateRow('privileged_categories', existingPriv.id, {
            category_code, confirm_doc_name, confirm_doc_number, is_confirmed
          });
          await logPersonAudit('UPDATE_PRIVILEGE', existingPriv.id, `Оновлено пільгу код ${category_code} для особи ID ${person.id}`);
        } else {
          await insertRow('privileged_categories', {
            person_id: person.id, category_code, confirm_doc_name, confirm_doc_number, is_confirmed
          });
          await logPersonAudit('ADD_PRIVILEGE', person.id, `Додано пільгову категорію код ${category_code}`);
        }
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
          await logPersonAudit('CHANGE_NAME_KEP', person.id, `Зміна ПІБ на ${last_name} ${first_name}. Підстава: ${reason}. КЕП: ${signature.provider}`, true);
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
    onAddPrivilege: person => openAddPrivilegeModal(person),
    onRefresh: async () => { await loadData(); draw(); }
  };

  function draw() {
    const q = searchQuery.trim().toLowerCase();
    const pMap = new Map(persons.map(p => [p.id, p]));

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

    let table;

    if (onlyPrivileged) {
      // Режим #privileged: кожен запис пільги окремим рядком із повними реквізитами
      const filteredPrivs = privList.filter(pr => {
        if (!q) return true;
        const p = pMap.get(pr.person_id);
        const hay = `${pr.id} ${pr.person_id} ${getFullName(p)} ${p?.rnokpp || ''} ${pr.category_code} ${pr.confirm_doc_name || ''} ${pr.confirm_doc_number || ''}`.toLowerCase();
        return hay.includes(q);
      });

      table = renderEdeboTable({
        title: pageTitle,
        columns: [
          { key: 'id', label: 'ID запису' },
          { key: 'person_id', label: 'ID ФО' },
          { key: 'full_name', label: 'ПІБ особи', render: r => {
            const p = pMap.get(r.person_id);
            return `<button type="button" class="person-link" data-person-id="${escapeHtml(r.person_id)}">${escapeHtml(getFullName(p) || '—')}</button>`;
          }},
          { key: 'category', label: 'Код та назва категорії (1–9)', render: r =>
            escapeHtml(`${r.ref_project_categories?.code || r.category_code} — ${r.ref_project_categories?.short_name || ''}`.trim()) },
          { key: 'confirm_doc_name', label: 'Підтвердний документ (назва)' },
          { key: 'confirm_doc_number', label: 'Номер документа' },
          { key: 'is_confirmed', label: 'Статус', render: r =>
            r.is_confirmed
              ? '<span class="badge-valid">✓ Підтверджено</span>'
              : '<span class="badge-pending">– Не підтверджено</span>' }
        ],
        rows: filteredPrivs,
        hideInactive,
        onToggleInactive: v => { hideInactive = v; draw(); },
        actions: [
          { label: 'Редагувати пільгу', min: 1, max: 1, onClick: ([pr]) => {
            const p = pMap.get(pr.person_id);
            if (p) openAddPrivilegeModal(p, pr);
          }},
          { label: 'Підтвердити / Зняти підтвердження', min: 1, onClick: async selected => {
            for (const pr of selected) {
              const next = !pr.is_confirmed;
              await updateRow('privileged_categories', pr.id, { is_confirmed: next });
              await logPersonAudit('TOGGLE_PRIVILEGE', pr.id, `Статус пільги ID ${pr.id}: ${next ? 'Підтверджено' : 'Не підтверджено'}`);
            }
            await loadData();
            draw();
          }},
          { label: 'Видалити помилкову пільгу', min: 1, max: 1, onClick: ([pr]) => {
            openModal({
              title: 'Видалення пільгової категорії',
              primaryBtnText: 'ВИДАЛИТИ',
              bodyHtml: `<p>Ви дійсно бажаєте видалити запис пільги <b>ID ${escapeHtml(pr.id)}</b> (код ${escapeHtml(pr.category_code)}, ${escapeHtml(pr.confirm_doc_number || '')})?</p>`,
              async onPrimaryClick() {
                await deleteRow('privileged_categories', pr.id);
                await logPersonAudit('DELETE_PRIVILEGE', pr.id, `Видалено пільгову категорію код ${pr.category_code}`);
                await loadData();
                draw();
              }
            });
          }}
        ]
      });
    } else {
      const filtered = persons.filter(p => {
        if (!q) return true;
        const hay = `${p.id} ${getFullName(p)} ${p.rnokpp || ''} ${p.id_doc_number || ''}`.toLowerCase();
        return hay.includes(q);
      });

      table = renderEdeboTable({
        title: pageTitle,
        columns: [
          { key: 'id', label: 'ID' },
          { key: 'full_name', label: 'ПІБ особи', render: r =>
            `<button type="button" class="person-link" data-person-id="${escapeHtml(r.id)}">${escapeHtml(getFullName(r))}</button>` },
          { key: 'birth_date', label: 'Дата нар.' },
          { key: 'rnokpp', label: 'РНОКПП', render: r => {
            if (r.rnokpp_refusal) return 'Відмова';
            const badge = r.rnokpp_status === 'ВАЛІДНИЙ' ? ' <span class="badge-valid">[ВАЛ]</span>'
              : r.rnokpp_status === 'НЕ ВАЛІДНИЙ' ? ' <span class="badge-invalid">[НЕВАЛ]</span>' : '';
            return escapeHtml(r.rnokpp || '—') + badge;
          }},
          { key: 'id_doc_number', label: 'Документ', render: r => escapeHtml(`${r.id_doc_series || ''} ${r.id_doc_number || ''}`.trim()) },
          { key: 'privileges', label: 'Пільги (1–9)', render: r => {
            const list = privMap.get(r.id) || [];
            return list.length ? escapeHtml(list.map(x => `${x.ref_project_categories?.code || x.category_code}${x.is_confirmed ? '✓' : '?'}`).join(', ')) : '—';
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
    }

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
