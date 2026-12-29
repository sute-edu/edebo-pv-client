import { supabase, insertRow, updateRow } from './supabase-client.js';
import { escapeHtml as h, renderStepper, renderEdeboTable, openModal, openKepModal } from './ui-components.js';
import { logAudit, safe } from './module-persons.js';

const STEPS = ['Усі', 'Заява надійшла з сайту', 'Затримано', 'Зареєстровано', 'Допущено', 'Рекомендовано', 'До наказу', 'Відмова'];
const SUBJECTS = ['Іноземна мова', 'Українська література', 'Біологія', 'Географія', 'Фізика', 'Хімія'];
const LANGS = ['Англійська мова', 'Німецька мова', 'Французька мова', 'Іспанська мова'];
const WAVES = ['До 1 грудня', 'До 1 березня']; // п. 11
const FUNDING = ['Кошти фізичних та/або юридичних осіб', 'Кошти державного бюджету'];
const GRANT_CAP = 3000; // п. 24, грн на місяць
const SUBSISTENCE = { 2026: 3328, 2027: 3691 }; // прожитковий мінімум працездатних на 1 січня (п. 22)

const options = (list, current) => list.map(o => `<option ${o === current ? 'selected' : ''}>${h(o)}</option>`).join('');
const select = (label, name, list, current) => `<label class="field">${label}<select name="${name}">${options(list, current)}</select></label>`;
const idSelect = (label, name, items, current, text, attr = '') => `<label class="field">${label}<select name="${name}" ${attr}>
  <option value="">— Оберіть —</option>${items.map(i =>
    `<option value="${i.id ?? i.code}" ${(i.id ?? i.code) === current ? 'selected' : ''}>${h(text(i))}</option>`).join('')}</select></label>`;
const check = (name, label, on) => `<label class="inline-check"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}> ${label}</label>`;
const input = (label, name, value = '', attr = '') => `<label class="field">${label}<input name="${name}" value="${h(value)}" ${attr}></label>`;
const val = (m, name) => m.querySelector(`[name="${name}"]`).value.trim();
const isOn = (m, name) => m.querySelector(`[name="${name}"]`).checked;
const fail = (m, text) => { m.querySelector('.error').textContent = text; return false; };
const fullName = p => p ? `${p.last_name} ${p.first_name} ${p.middle_name || ''}` : '—';
const heading = text => Object.assign(document.createElement('h2'), { className: 'page-title', textContent: text });
const notice = text => openModal({ title: 'Попередження ЄДЕБО', primaryBtnText: 'ЗРОЗУМІЛО', bodyHtml: `<p>${h(text)}</p>` });
/** Залишає лише записи, для яких дія дозволена. */
const only = (list, test, message, action) => {
  const ok = list.filter(test);
  if (ok.length) action(ok); else notice(message);
};

/** Заяви (#admissions) та накази (#orders) */
export async function renderAdmissionsModule(view, mode = 'admissions') {
  let apps = [], persons = [], plans = [], categories = [], students = [];
  let step = mode === 'orders' ? STEPS.indexOf('До наказу') : 0;
  let hideInactive = true;

  async function load() {
    const res = await Promise.all([
      supabase.from('applications').select('*, physical_persons(last_name, first_name, middle_name, rnokpp), study_plans(duration_months)').order('id', { ascending: false }),
      supabase.from('physical_persons').select('id, last_name, first_name, middle_name, rnokpp').order('last_name'),
      supabase.from('study_plans').select('*').order('id'),
      supabase.from('ref_project_categories').select('*').order('code'),
      supabase.from('students_pv').select('id, person_id, application_id, status')
    ]);
    const bad = res.find(r => r.error);
    if (bad) throw bad.error;
    const [a, p, pl, c, s] = res.map(r => r.data);
    [persons, plans, categories, students] = [p, pl, c, s];
    apps = a.map(x => ({ ...x,
      active: x.status !== 'Скасовано',
      person_name: fullName(x.physical_persons),
      rnokpp: x.physical_persons?.rnokpp || '—',
      has_card: s.some(st => st.application_id === x.id) }));
  }
  const reload = async () => { await load(); draw(); };

  function openApplication(app = null) {
    const locked = app && (app.status === 'До наказу' || app.has_card);
    if (locked) return notice('Заяву вже включено до наказу, редагування заблоковано.');
    const modal = openModal({
      title: app ? `Редагування заяви № ${app.id}` : 'Нова заява вступника', primaryBtnText: 'ЗБЕРЕГТИ',
      bodyHtml: `<div class="form-section"><div class="form-section-title">1) Вступник</div>
          ${idSelect('Фізична особа *', 'person_id', persons, app?.person_id, p => `[${p.id}] ${fullName(p)} (РНОКПП: ${p.rnokpp || 'немає'})`, app ? 'disabled' : '')}
          <div class="grid-2">${idSelect('Категорія (п. 4) *', 'category_code', categories, app?.category_code, c => `[${c.code}] ${c.short_name}`)}
          ${idSelect('Освітня програма *', 'study_plan_id', plans, app?.study_plan_id, p => `${p.plan_name} (${p.duration_months} міс.)`)}</div></div>
        <div class="form-section"><div class="form-section-title">2) Параметри навчання (п. 11, 13)</div><div class="grid-2">
          ${select('Форма *', 'study_form', ['Денна', 'Дистанційна'], app?.study_form)}
          ${select('Фінансування *', 'funding_source', FUNDING, app?.funding_source)}
          ${select('Предмет на вибір *', 'elective_subject', SUBJECTS, app?.elective_subject)}
          ${select('Іноземна мова', 'elective_lang_detail', ['—', ...LANGS], app?.elective_lang_detail || '—')}
          ${select('Хвиля зарахування', 'enrollment_wave', WAVES, app?.enrollment_wave || WAVES[1])}
          ${select('Статус', 'status', STEPS.slice(1).filter(s => s !== 'До наказу'), app?.status || 'Зареєстровано')}</div></div>
        <div class="form-section"><div class="form-section-title">3) Перевірки приймальної комісії</div>
          ${check('motivation_letter_received', 'Мотиваційний лист отримано (п. 13)', app?.motivation_letter_received)}
          ${check('needs_dormitory', 'Потребує гуртожитку (п. 20)', app?.needs_dormitory)}
          ${check('eligibility_checked', '<b>Перевірено за п. 12:</b> має (завершує) повну середню освіту; раніше не навчалася на ПВ та не була здобувачем вищої освіти 1–2 рівня за бюджет (крім тих, хто не розпочав) чи за кошти осіб *', app?.eligibility_checked)}</div>
        <p class="error"></p>`,
      async onPrimaryClick(m) {
        const personId = Number(val(m, 'person_id')), code = Number(val(m, 'category_code')), planId = Number(val(m, 'study_plan_id'));
        const subject = val(m, 'elective_subject'), lang = val(m, 'elective_lang_detail');
        if (!personId || !code || !planId) return fail(m, 'Оберіть особу, категорію та освітню програму!');
        if (!isOn(m, 'eligibility_checked')) return fail(m, 'Без перевірки за п. 12 заяву зареєструвати неможливо!');
        if (subject === SUBJECTS[0] && lang === '—') return fail(m, 'Вкажіть конкретну іноземну мову (п. 13)!');
        if (!app) {
          if (students.some(s => s.person_id === personId && s.status !== 'Скасовано')) return fail(m, 'Блокування за п. 12: картка слухача вже існує.');
          if (apps.some(a => a.person_id === personId && !['Відмова', 'Скасовано'].includes(a.status))) return fail(m, 'Для цієї особи вже є чинна заява.');
        }
        const payload = {
          person_id: personId, category_code: code, study_plan_id: planId,
          study_form: val(m, 'study_form'), funding_source: val(m, 'funding_source'),
          elective_subject: subject, elective_lang_detail: subject === SUBJECTS[0] ? lang : null,
          enrollment_wave: val(m, 'enrollment_wave'), status: val(m, 'status'),
          motivation_letter_received: isOn(m, 'motivation_letter_received'),
          needs_dormitory: isOn(m, 'needs_dormitory'), eligibility_checked: true
        };
        const saved = app ? await updateRow('applications', app.id, payload) : await insertRow('applications', payload);
        await logAudit('Приймальна комісія ПВ', saved.id, app ? 'РЕДАГУВАННЯ ЗАЯВИ' : 'РЕЄСТРАЦІЯ ЗАЯВИ', payload);
        await safe(async () => {}, reload);
      }
    });
    modal.querySelector('.modal').classList.add('wide');
  }

  function openOrder(list) {
    openModal({
      title: `Наказ про зарахування (${list.length} осіб)`, primaryBtnText: 'ПІДПИСАТИ КЕП',
      bodyHtml: input('Номер наказу *', 'order_number') +
        input('Дата наказу *', 'order_date', new Date().toLocaleDateString('sv-SE'), 'type="date"') +
        select('Хвиля', 'enrollment_wave', WAVES, list[0].enrollment_wave) +
        `<p>${list.map(a => h(`№${a.id} ${a.person_name}`)).join(', ')}</p><p class="error"></p>`,
      onPrimaryClick(m) {
        const number = val(m, 'order_number'), date = val(m, 'order_date'), wave = val(m, 'enrollment_wave');
        if (!number || !date) return fail(m, 'Вкажіть номер та дату наказу!');
        const day = date.slice(5);
        const inTime = wave === WAVES[0] ? day >= '07-01' && day <= '12-01' : day > '12-01' || day <= '03-01';
        if (!inTime) return fail(m, `Дата наказу не відповідає хвилі «${wave}» (п. 11).`);
        openKepModal(() => safe(async () => {
          for (const a of list) {
            const patch = { status: 'До наказу', order_number: number, order_date: date, enrollment_wave: wave };
            await updateRow('applications', a.id, patch);
            await logAudit('Накази про зарахування', a.id, 'ВКЛЮЧЕННЯ ДО НАКАЗУ', patch, true);
          }
        }, reload));
      }
    });
  }

  function openCards(list) {
    openModal({
      title: `Картки слухачів 0 курсу (${list.length} осіб)`, primaryBtnText: 'СТВОРИТИ КАРТКИ',
      bodyHtml: input('Академічна група *', 'group_code') + input('Початок навчання *', 'start', '', 'type="date"') +
        input('Планове завершення *', 'end', '', 'type="date"') +
        input(`Вартість місяця навчання, грн (грант не більше ${GRANT_CAP}) *`, 'cost', '', 'type="number" min="1" step="0.01"') +
        check('no_payments', 'Слухачі не отримують інших виплат з держбюджету (умова споживчої допомоги, п. 2)', false) +
        '<p>Грант: кат. 1–4, денна форма, оплата фізичними особами (п. 22). Перевірте також виняток за Постановою № 318.</p><p class="error"></p>',
      async onPrimaryClick(m) {
        const group = val(m, 'group_code'), start = val(m, 'start'), end = val(m, 'end'), cost = Number(val(m, 'cost'));
        if (!group || !start || !end || !(cost > 0)) return fail(m, 'Заповніть усі обов’язкові поля!');
        if (end <= start) return fail(m, 'Дата завершення має бути пізніше дати початку.');
        const isGrant = a => a.category_code <= 4 && a.study_form === 'Денна' && a.funding_source === FUNDING[0];
        const aid = SUBSISTENCE[start.slice(0, 4)];
        if (!aid && list.some(isGrant)) return fail(m, 'Для цього року не задано прожитковий мінімум.');
        await safe(async () => {
          for (const a of list) {
            const months = a.study_plans?.duration_months;
            if (!months) throw new Error(`Заява №${a.id}: у програмі не вказано тривалість`);
            const student = await insertRow('students_pv', {
              person_id: a.person_id, application_id: a.id, study_plan_id: a.study_plan_id, category_code: a.category_code,
              status: 'Навчаються', group_code: group, study_form: a.study_form, funding_source: a.funding_source,
              duration_months: months, study_start_date: start, planned_end_date: end, actual_attendance_started: false });
            if (isGrant(a)) {
              const rate = Math.min(cost, GRANT_CAP);
              await insertRow('grants_finances', { student_id: student.id, grant_monthly_rate: rate,
                grant_total_amount: rate * months, diia_status: 'Не сформовано',
                consumer_aid_eligible: isOn(m, 'no_payments'), consumer_aid_monthly: aid });
            }
            await logAudit('Контингент слухачів', student.id, 'СТВОРЕННЯ КАРТКИ З НАКАЗУ', { application_id: a.id, group_code: group });
          }
        }, reload);
      }
    });
  }

  const setStatus = (list, status) => safe(async () => {
    for (const a of list) {
      await updateRow('applications', a.id, { status });
      await logAudit('Приймальна комісія ПВ', a.id, 'ЗМІНА СТАТУСУ', { status });
    }
  }, reload);

  function draw() {
    const pool = apps.filter(a => !hideInactive || a.active);
    const steps = STEPS.map((label, i) => ({ label, count: pool.filter(a => !i || a.status === label).length }));
    const table = renderEdeboTable({
      title: mode === 'orders' ? 'Накази та картки слухачів' : 'Реєстр заяв вступників',
      rows: apps.filter(a => !step || a.status === STEPS[step]), hideInactive,
      onToggleInactive: v => { hideInactive = v; draw(); },
      columns: [
        { key: 'id', label: 'ID заяви', render: r => `<span class="link-id" data-id="${h(r.id)}">${h(r.id)}</span>` },
        { key: 'person_name', label: 'ПІБ вступника' }, { key: 'rnokpp', label: 'РНОКПП' },
        { key: 'category_code', label: 'Кат.' }, { key: 'study_form', label: 'Форма' },
        { key: 'elective_subject', label: 'Предмет на вибір', render: r => h(r.elective_lang_detail || r.elective_subject) },
        { key: 'funding_source', label: 'Фінансування', render: r => r.funding_source === FUNDING[1] ? 'Бюджет' : 'Контракт / Грант' },
        { key: 'order_number', label: 'Наказ / Хвиля', render: r => r.order_number ? h(`№ ${r.order_number} (${r.enrollment_wave || ''})`) : '—' },
        { key: 'status', label: 'Статус', render: r => {
          const ok = ['Допущено', 'Рекомендовано', 'До наказу'].includes(r.status);
          return `<span class="status-icon ${ok ? '' : 'off'}">${ok ? '✓' : '•'}</span>${h(r.status)}${r.has_card ? ' <b>[Картка ✓]</b>' : ''}`;
        } }
      ],
      actions: [
        { label: 'Зареєструвати заяву', onClick: () => openApplication() },
        { label: 'Редагувати заяву', min: 1, max: 1, onClick: ([a]) => openApplication(a) },
        { label: 'Допустити', min: 1, onClick: s => only(s, a => STEPS.slice(1, 4).includes(a.status),
          'Допустити можна лише нові, затримані або зареєстровані заяви.', ok => setStatus(ok, 'Допущено')) },
        { label: 'Рекомендувати', min: 1, onClick: s => only(s, a => a.status === 'Допущено',
          'Рекомендувати можна лише допущені заяви.', ok => setStatus(ok, 'Рекомендовано')) },
        { label: 'Включити до наказу (КЕП)', min: 1, onClick: s => only(s, a => a.status === 'Рекомендовано',
          'До наказу включаються лише рекомендовані заяви.', openOrder) },
        { label: 'Створити картки слухачів', min: 1, onClick: s => only(s, a => a.status === 'До наказу' && !a.has_card,
          'Потрібні заяви «До наказу» без картки слухача.', openCards) },
        { label: 'Відмовити', min: 1, onClick: s => only(s, a => !a.has_card && a.status !== 'До наказу',
          'Зарахованим відмовити не можна: потрібне скасування наказу.', ok => setStatus(ok, 'Відмова')) }
      ]
    });
    table.addEventListener('click', e => {
      const link = e.target.closest('[data-id]');
      if (link) openApplication(apps.find(a => String(a.id) === link.dataset.id));
    });
    view.replaceChildren(
      heading(`Приймальна комісія ПВ — ${mode === 'orders' ? 'Накази про зарахування' : 'Заяви на вступ'}`),
      renderStepper(steps, step, i => { step = i; draw(); }), table);
  }

  await reload();
}

/** Контракти (#contracts) */
export async function renderContractsModule(view) {
  let apps = [], hideInactive = true;

  async function reload() {
    const { data, error } = await supabase.from('applications')
      .select('*, physical_persons(last_name, first_name, middle_name)')
      .eq('funding_source', FUNDING[0]).order('id', { ascending: false });
    if (error) throw error;
    apps = data.map(a => ({ ...a, active: !['Відмова', 'Скасовано'].includes(a.status), person_name: fullName(a.physical_persons) }));
    draw();
  }

  function draw() {
    view.replaceChildren(heading('Приймальна комісія ПВ — Контракти та оплата'), renderEdeboTable({
      title: 'Договори про фінансові зобов’язання (п. 13)', rows: apps, hideInactive,
      onToggleInactive: v => { hideInactive = v; },
      columns: [
        { key: 'id', label: 'ID заяви' }, { key: 'person_name', label: 'ПІБ' }, { key: 'category_code', label: 'Кат.' },
        { key: 'contract_number', label: '№ договору', render: r => h(r.contract_number || 'Не сформовано') },
        { key: 'contract_date', label: 'Дата', render: r => h(r.contract_date || '—') },
        { key: 'status', label: 'Статус заяви' }
      ],
      actions: [{ label: 'Сформувати договір (КЕП)', min: 1, onClick: s => only(s, a => a.active && !a.contract_number,
        'Вибрані заяви неактивні або вже мають договір.', list => openKepModal(() => safe(async () => {
          const date = new Date().toLocaleDateString('sv-SE');
          for (const a of list) {
            const patch = { contract_number: `ДПВ-${a.id}/${date.slice(2, 4)}`, contract_date: date };
            await updateRow('applications', a.id, patch);
            await logAudit('Контракти', a.id, 'ФОРМУВАННЯ ДОГОВОРУ', patch, true);
          }
        }, reload))) }]
    }));
  }

  await reload();
}
