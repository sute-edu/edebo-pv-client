import { supabase, insertRow, updateRow } from './supabase-client.js';
import { escapeHtml as h, renderEdeboTable, openModal, openKepModal } from './ui-components.js';

export const CURATOR = 'Ісіков Ярослав Андрійович';

/** Журнал аудиту. КЕП у застосунку імітується, тому kep_signature_used = false. */
export async function logAudit(moduleName, recordId, actionType, newValue, simulatedKep = false) {
  const { error } = await supabase.from('audit_logs').insert({
    module_name: moduleName, record_id: String(recordId), action_type: actionType,
    new_value: simulatedKep ? { ...newValue, simulated_kep: true } : newValue,
    user_full_name: CURATOR, kep_signature_used: false
  });
  if (error) console.warn('Аудит не записано:', error.message);
}

/** Виконує дію, показує помилку та в будь-якому разі оновлює реєстр. */
export async function safe(action, reload) {
  try { await action(); } catch (err) { alert(`Помилка: ${err.message}`); }
  try { await reload(); } catch (err) { alert(`Не вдалося оновити список: ${err.message}`); }
}

const TR = { а:'a', б:'b', в:'v', г:'h', ґ:'g', д:'d', е:'e', є:'ie', ж:'zh', з:'z', и:'y', і:'i', ї:'i', й:'i', к:'k', л:'l',
  м:'m', н:'n', о:'o', п:'p', р:'r', с:'s', т:'t', у:'u', ф:'f', х:'kh', ц:'ts', ч:'ch', ш:'sh', щ:'shch', ь:'', ю:'iu', я:'ia', '’':'', "'":'' };
const TR_START = { є:'ye', ї:'yi', й:'y', ю:'yu', я:'ya' };

function translit(text) {
  return String(text || '').trim().split(/([\s-]+)/).map(word => [...word].map((ch, i) => {
    const low = ch.toLowerCase();
    let res = (i === 0 && TR_START[low]) || (low === 'г' && word[i - 1]?.toLowerCase() === 'з' ? 'gh' : TR[low] ?? low);
    return ch !== low && res ? res[0].toUpperCase() + res.slice(1) : res;
  }).join('')).join('');
}

/** Контрольна цифра РНОКПП. Не замінює звірку з ДРФО. */
export function isValidRnokpp(code) {
  if (!/^\d{10}$/.test(code || '')) return false;
  const sum = [-1, 5, 7, 9, 4, 6, 10, 5, 7].reduce((s, w, i) => s + w * Number(code[i]), 0);
  return (((sum % 11) + 11) % 11) % 10 === Number(code[9]);
}
const rnokppStatus = p =>
  (p.rnokpp_refusal ? Boolean(p.rnokpp) : isValidRnokpp(p.rnokpp)) ? 'ВАЛІДНИЙ' : 'НЕ ВАЛІДНИЙ';

const field = (label, name, value, extra = '') =>
  `<label class="field">${label}<input name="${name}" value="${h(value)}" ${extra}></label>`;
const select = (label, name, options, current) =>
  `<label class="field">${label}<select name="${name}">${options.map(o =>
    `<option ${o === current ? 'selected' : ''}>${h(o)}</option>`).join('')}</select></label>`;
const section = (title, html) => `<div class="form-section"><div class="form-section-title">${title}</div>${html}</div>`;
const value = (m, name) => m.querySelector(`[name="${name}"]`)?.value.trim() || '';
const fail = (m, text) => { m.querySelector('.error').textContent = text; return false; };

const ID_DOCS = ['Паспорт громадянина України з безконтактним електронним носієм', 'Паспорт громадянина України (поліграфічний)',
  'Паспорт громадянина України для виїзду за кордон', 'Паспортний документ іноземця'];
const EDU_DOCS = ['Свідоцтво про здобуття повної загальної середньої освіти (з 2019)', 'Атестат про повну загальну середню освіту (до 2019)',
  'Довідка про навчання на останньому році (ЗЗСО / ПТО / ФПО)', 'Документ про освіту іноземного зразка (п. 14)'];

const confirmation = () => ({ is_confirmed: true, confirmed_by: CURATOR, confirmed_at: new Date().toISOString() });

/** 1.1. Реєстр фізичних осіб (#persons) */
export async function renderPersonsModule(view) {
  let persons = [], categories = [], query = '', hideInactive = true;

  view.innerHTML = `<h2 class="page-title">Фізичні особи — Реєстр персональних карток</h2>
    <div class="filter-bar">
      <label class="field">Пошук: ПІБ, РНОКПП, номер документа або ID<input id="person-search" autocomplete="off"></label>
      <button type="button" class="btn secondary" id="clear">ОЧИСТИТИ</button>
    </div><div id="list"></div>`;
  const input = view.querySelector('#person-search');
  input.addEventListener('input', () => { query = input.value.trim().toLowerCase(); draw(); });
  view.querySelector('#clear').addEventListener('click', () => { input.value = query = ''; draw(); });

  async function load() {
    const [p, c] = await Promise.all([
      supabase.from('physical_persons')
        .select('*, privileged_categories(id, category_code, is_confirmed)').order('id', { ascending: false }),
      supabase.from('ref_project_categories').select('*').order('code')
    ]);
    if (p.error || c.error) throw p.error || c.error;
    persons = p.data.map(x => ({ ...x, active: !x.is_blocked }));
    categories = c.data;
  }
  const reload = async () => { await load(); draw(); };

  const categorySelect = required => `<label class="field">Категорія за п. 4 (1–9)${required ? ' *' : ''}
    <select name="category_code">${required ? '' : '<option value="">— Не вказувати —</option>'}
    ${categories.map(c => `<option value="${c.code}">[${c.code}] ${h(c.short_name)}</option>`).join('')}</select></label>`;

  function openPerson(p = null) {
    const nameAttr = p ? 'readonly title="Зміна ПІБ — через окрему дію з КЕП"' : '';
    const modal = openModal({
      title: p ? `Картка фізичної особи (ID: ${p.id})` : 'Створення фізичної особи',
      bodyHtml:
        section('1) Персональні дані', `<div class="grid-3">
          ${field('Прізвище *', 'last_name', p?.last_name, nameAttr)}${field('Ім’я *', 'first_name', p?.first_name, nameAttr)}
          ${field('По батькові', 'middle_name', p?.middle_name, nameAttr)}
          ${field('Прізвище (англ.)', 'last_name_en', p?.last_name_en)}${field('Ім’я (англ.)', 'first_name_en', p?.first_name_en)}
          ${field('Дата народження *', 'birth_date', p?.birth_date, 'type="date"')}
          ${select('Стать *', 'gender', ['Чоловіча', 'Жіноча'], p?.gender)}
          ${field('Громадянство *', 'citizenship', p?.citizenship || 'Україна')}${field('Телефон', 'phone', p?.phone, 'placeholder="+380…"')}
          </div><button type="button" class="btn secondary" id="translit">ТРАНСЛІТЕРУВАТИ ПІБ</button>`) +
        section('2) Документ, що посвідчує особу', select('Вид документа *', 'id_doc_type', ID_DOCS, p?.id_doc_type) +
          `<div class="grid-2">${field('Серія', 'id_doc_series', p?.id_doc_series)}${field('Номер *', 'id_doc_number', p?.id_doc_number)}</div>
          <div class="grid-3">${field('Дата видачі', 'id_doc_issue_date', p?.id_doc_issue_date, 'type="date"')}
          ${field('Дійсний до', 'id_doc_valid_until', p?.id_doc_valid_until, 'type="date"')}${field('Ким виданий', 'id_doc_issued_by', p?.id_doc_issued_by)}</div>`) +
        section('3) Документ про освіту', select('Вид документа *', 'edu_doc_type', EDU_DOCS, p?.edu_doc_type) +
          `<div class="grid-2">${field('Серія', 'edu_doc_series', p?.edu_doc_series)}${field('Номер *', 'edu_doc_number', p?.edu_doc_number)}</div>
          ${field('Заклад освіти, що видав документ', 'edu_doc_institution', p?.edu_doc_institution)}`) +
        section('4) РНОКПП', `<div class="grid-2">
          ${field('РНОКПП (або серія та номер паспорта)', 'rnokpp', p?.rnokpp, 'maxlength="10"')}
          ${field('УНЗР', 'unzr', p?.unzr, 'placeholder="РРРРММДД-ХХХХХ"')}</div>
          <label class="inline-check"><input type="checkbox" name="rnokpp_refusal" ${p?.rnokpp_refusal ? 'checked' : ''}> Відмітка в паспорті про відмову від РНОКПП</label>`) +
        (p ? '' : section('5) Пільгова категорія (за наявності)', `<div class="grid-2">${categorySelect(false)}
          ${field('Підтвердний документ (назва, №, дата)', 'confirm_doc_name', '')}</div>`)) +
        '<p class="error"></p>',
      async onPrimaryClick(m) {
        const payload = {};
        ['last_name', 'first_name', 'birth_date', 'gender', 'citizenship', 'id_doc_type', 'id_doc_number', 'edu_doc_type', 'edu_doc_number']
          .forEach(k => { payload[k] = value(m, k); });
        ['middle_name', 'phone', 'id_doc_series', 'id_doc_issue_date', 'id_doc_valid_until', 'id_doc_issued_by',
          'edu_doc_series', 'edu_doc_institution', 'rnokpp', 'unzr'].forEach(k => { payload[k] = value(m, k) || null; });
        payload.last_name_en = value(m, 'last_name_en') || translit(payload.last_name);
        payload.first_name_en = value(m, 'first_name_en') || translit(payload.first_name);
        payload.rnokpp_refusal = m.querySelector('[name="rnokpp_refusal"]').checked;

        if (['last_name', 'first_name', 'birth_date', 'id_doc_number', 'edu_doc_number'].some(k => !payload[k]))
          return fail(m, 'Заповніть усі поля, позначені зірочкою (*)!');
        if (payload.rnokpp && !payload.rnokpp_refusal && !isValidRnokpp(payload.rnokpp))
          return fail(m, 'РНОКПП невалідний: перевірте 10 цифр.');
        const code = value(m, 'category_code'), doc = value(m, 'confirm_doc_name');
        if (code && !doc) return fail(m, 'Вкажіть підтвердний документ пільгової категорії!');

        if (p) {
          if (payload.rnokpp !== p.rnokpp || payload.rnokpp_refusal !== p.rnokpp_refusal) payload.rnokpp_status = rnokppStatus(payload);
          await updateRow('physical_persons', p.id, payload);
          await logAudit('Фізичні особи', p.id, 'РЕДАГУВАННЯ КАРТКИ ФО', payload);
        } else {
          const created = await insertRow('physical_persons', payload);
          await logAudit('Фізичні особи', created.id, 'СТВОРЕННЯ КАРТКИ ФО', payload);
          // Картка вже створена: помилка категорії не повинна призвести до повторного створення особи
          if (code) await safe(() => insertRow('privileged_categories',
            { person_id: created.id, category_code: Number(code), confirm_doc_name: doc, ...confirmation() }), async () => {});
        }
        await safe(async () => {}, reload);
      }
    });
    modal.querySelector('.modal').classList.add('wide');
    modal.querySelector('#translit').addEventListener('click', () => {
      for (const k of ['last_name', 'first_name']) modal.querySelector(`[name="${k}_en"]`).value = translit(value(modal, k));
    });
  }

  function openPrivilege(p) {
    openModal({
      title: `Пільгова категорія: ${p.last_name} ${p.first_name}`,
      primaryBtnText: 'СТВОРИТИ ТА ПІДТВЕРДИТИ',
      bodyHtml: categorySelect(true) + field('Назва та реквізити підтвердного документа *', 'confirm_doc_name', '') +
        field('Номер документа', 'confirm_doc_number', '') + '<p class="error"></p>',
      async onPrimaryClick(m) {
        const code = Number(value(m, 'category_code')), doc = value(m, 'confirm_doc_name');
        if (!code || !doc) return fail(m, 'Оберіть категорію та вкажіть реквізити документа!');
        if (p.privileged_categories.some(c => c.category_code === code)) return fail(m, 'Цю категорію вже додано.');
        await insertRow('privileged_categories', { person_id: p.id, category_code: code, confirm_doc_name: doc,
          confirm_doc_number: value(m, 'confirm_doc_number') || null, ...confirmation() });
        await logAudit('Пільгові категорії', p.id, 'ПІДТВЕРДЖЕННЯ КАТЕГОРІЇ', { category_code: code, doc });
        await safe(async () => {}, reload);
      }
    });
  }

  function openRename(p) {
    openModal({
      title: `Зміна ПІБ (ID: ${p.id})`, primaryBtnText: 'ПІДПИСАТИ КЕП',
      bodyHtml: field('Нове прізвище *', 'last_name', p.last_name) + field('Нове ім’я *', 'first_name', p.first_name) +
        field('Нове по батькові', 'middle_name', p.middle_name) + field('Підстава зміни (документ) *', 'reason', '') + '<p class="error"></p>',
      onPrimaryClick(m) {
        const [ln, fn, mn, reason] = ['last_name', 'first_name', 'middle_name', 'reason'].map(k => value(m, k));
        if (!ln || !fn || !reason) return fail(m, 'Заповніть нове ПІБ та підставу зміни!');
        openKepModal(() => safe(async () => {
          await updateRow('physical_persons', p.id, { last_name: ln, first_name: fn, middle_name: mn || null,
            last_name_en: translit(ln), first_name_en: translit(fn) });
          await logAudit('Фізичні особи', p.id, 'ЗМІНА ПІБ', { old: `${p.last_name} ${p.first_name}`, new: `${ln} ${fn}`, reason }, true);
        }, reload));
      }
    });
  }

  function draw() {
    const rows = persons.filter(p => !query || [p.id, `${p.last_name} ${p.first_name} ${p.middle_name || ''}`,
      p.rnokpp, p.id_doc_number, `${p.id_doc_series || ''}${p.id_doc_number || ''}`, p.edu_doc_number]
      .some(v => String(v ?? '').toLowerCase().includes(query)));
    const table = renderEdeboTable({
      title: 'Реєстр фізичних осіб', rows, hideInactive,
      onToggleInactive: v => { hideInactive = v; },
      columns: [
        { key: 'id', label: 'ID особи', render: r => `<span class="link-id" data-id="${h(r.id)}">${h(r.id)}</span>` },
        { key: 'name', label: 'ПІБ', render: r => h(`${r.last_name} ${r.first_name} ${r.middle_name || ''}`) },
        { key: 'birth_date', label: 'Дата нар.' },
        { key: 'rnokpp', label: 'РНОКПП / Статус', render: r => {
          const cls = { 'ВАЛІДНИЙ': 'badge-valid', 'НЕ ВАЛІДНИЙ': 'badge-invalid' }[r.rnokpp_status] || 'badge-unverified';
          return `${h(r.rnokpp || '—')} <span class="${cls}">[${h(r.rnokpp_status || 'НЕ ПЕРЕВІРЕНО')}]</span>`;
        } },
        { key: 'doc', label: 'Посвідчення особи', render: r => h(`${r.id_doc_series || ''} ${r.id_doc_number || ''}`) },
        { key: 'edu', label: 'Документ про освіту', render: r => h(`${r.edu_doc_series || ''} ${r.edu_doc_number || ''}`) },
        { key: 'priv', label: 'Пільгова категорія', render: r => (r.privileged_categories || []).map(c =>
          `<span class="status-icon ${c.is_confirmed ? '' : 'off'}">${c.is_confirmed ? '✓' : '?'}</span>Кат. ${h(c.category_code)}`).join(', ') || 'Не вказано' }
      ],
      actions: [
        { label: 'Додати особу', onClick: () => openPerson() },
        { label: 'Редагувати картку ФО', min: 1, max: 1, onClick: ([p]) => openPerson(p) },
        { label: 'Перевірити контрольну цифру РНОКПП', min: 1, onClick: selected => safe(async () => {
          for (const p of selected) {
            const status = rnokppStatus(p);
            await updateRow('physical_persons', p.id, { rnokpp_status: status });
            await logAudit('Фізичні особи', p.id, 'ПЕРЕВІРКА РНОКПП', { status });
          }
        }, reload) },
        { label: 'Додати пільгову категорію', min: 1, max: 1, onClick: ([p]) => openPrivilege(p) },
        { label: 'Зміна ПІБ (КЕП)', min: 1, max: 1, onClick: ([p]) => openRename(p) }
      ]
    });
    table.addEventListener('click', e => {
      const link = e.target.closest('[data-id]');
      if (link) openPerson(persons.find(p => String(p.id) === link.dataset.id));
    });
    view.querySelector('#list').replaceChildren(table);
  }

  await reload();
}

/** 1.2. Особи з пільговими категоріями (#privileged) */
export async function renderPrivilegedModule(view) {
  let rows = [], hideInactive = true;

  async function reload() {
    const { data, error } = await supabase.from('privileged_categories')
      .select('*, physical_persons(last_name, first_name, middle_name), ref_project_categories(short_name)')
      .order('id', { ascending: false });
    if (error) throw error;
    rows = data.map(r => {
      const p = r.physical_persons;
      return { ...r,
        person_name: p ? `${p.last_name} ${p.first_name} ${p.middle_name || ''}` : '—',
        category: `[${r.category_code}] ${r.ref_project_categories?.short_name || ''}`,
        grant: r.category_code <= 4 ? 'Кат. 1–4: за умовами п. 22' : 'Ні' };
    });
    draw();
  }

  const setConfirmed = (selected, on) => safe(async () => {
    for (const r of selected) {
      await updateRow('privileged_categories', r.id, on ? confirmation() : { is_confirmed: false, confirmed_by: null, confirmed_at: null });
      await logAudit('Пільгові категорії', r.person_id, on ? 'ПІДТВЕРДЖЕННЯ КАТЕГОРІЇ' : 'СКАСУВАННЯ ПІДТВЕРДЖЕННЯ', { id: r.id });
    }
  }, reload);

  function draw() {
    const title = document.createElement('h2');
    title.className = 'page-title';
    title.textContent = 'Особи з пільговими категоріями (коди 1–9)';
    view.replaceChildren(title, renderEdeboTable({
      title: 'Учасники проєкту за п. 4 Постанови КМУ № 1628', rows, hideInactive,
      onToggleInactive: v => { hideInactive = v; },
      columns: [
        { key: 'person_id', label: 'ID ФО' }, { key: 'person_name', label: 'ПІБ' }, { key: 'category', label: 'Категорія' },
        { key: 'grant', label: 'Право на держгрант' }, { key: 'confirm_doc_name', label: 'Підтвердний документ' },
        { key: 'is_confirmed', label: 'Статус', render: r =>
          `<span class="status-icon ${r.is_confirmed ? '' : 'off'}">${r.is_confirmed ? '✓' : '–'}</span>${r.is_confirmed ? 'Підтверджено' : 'Очікує'}` }
      ],
      actions: [
        { label: 'Підтвердити категорію', min: 1, onClick: s => setConfirmed(s, true) },
        { label: 'Скасувати підтвердження', min: 1, onClick: s => setConfirmed(s, false) }
      ]
    }));
  }

  await reload();
}
