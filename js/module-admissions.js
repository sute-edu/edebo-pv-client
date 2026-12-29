import { supabase, insertRow, updateRow } from './supabase-client.js';
import { escapeHtml, renderStepper, renderEdeboTable, openModal, openKepModal, bindPersonLinks } from './ui-components.js';

const APP_STATUSES = [
  'Усі',
  'Заява надійшла з сайту',
  'Затримано',
  'Зареєстровано',
  'Допущено',
  'Рекомендовано',
  'До наказу',
  'Відмова'
];

const FOURTH_SUBJECTS = [
  'Історія України',
  'Українська література',
  'Біологія',
  'Географія',
  'Фізика',
  'Хімія',
  'Іноземна мова'
];

const FOREIGN_LANGUAGES = ['Англійська', 'Німецька', 'Французька', 'Іспанська'];

function personName(p) {
  return p ? [p.last_name, p.first_name, p.middle_name].filter(Boolean).join(' ') : '—';
}

export async function renderAdmissionsModule(workspace, route) {
  const pageTitle = route === 'orders'
    ? 'Накази про зарахування'
    : route === 'contracts'
      ? 'Контракти та оплата'
      : 'Заяви на вступ';

  let apps = [];
  let persons = [];
  let categories = [];
  let studyPlans = [];
  let activeStep = route === 'orders' ? APP_STATUSES.indexOf('До наказу') : 0;
  let hideInactive = true;

  async function loadData() {
    const [aRes, pRes, cRes, spRes] = await Promise.all([
      supabase.from('applications').select('*').order('id', { ascending: false }),
      supabase.from('physical_persons').select('*').order('last_name'),
      supabase.from('ref_project_categories').select('*').order('code'),
      supabase.from('study_plans').select('*').order('plan_name')
    ]);
    if (aRes.error) throw aRes.error;
    apps = aRes.data || [];
    persons = pRes.data || [];
    categories = cRes.data || [];
    studyPlans = spRes.data || [];
  }

  async function logAudit(actionType, recordId, newValue, kepUsed = false) {
    try {
      await insertRow('audit_logs', {
        module_name: 'applications',
        record_id: String(recordId),
        action_type: actionType,
        new_value: newValue,
        user_full_name: 'Ісіков Ярослав Андрійович',
        kep_signature_used: kepUsed
      });
    } catch {
      // не блокує основну дію
    }
  }

  function openApplicationModal(row = null) {
    const pOptions = persons.map(p =>
      `<option value="${escapeHtml(p.id)}" ${row?.person_id === p.id ? 'selected' : ''}>[${p.id}] ${escapeHtml(personName(p))} (${escapeHtml(p.rnokpp || p.id_doc_number || '')})</option>`).join('');
    const cOptions = categories.map(c =>
      `<option value="${escapeHtml(c.code)}" ${Number(row?.category_code) === Number(c.code) ? 'selected' : ''}>${escapeHtml(c.code)} — ${escapeHtml(c.short_name)}</option>`).join('');
    const spOptions = studyPlans.map(sp =>
      `<option value="${escapeHtml(sp.id)}" ${row?.study_plan_id === sp.id ? 'selected' : ''}>${escapeHtml(sp.plan_name)} (${escapeHtml(sp.duration_months)} міс.)</option>`).join('');
    const subjOptions = FOURTH_SUBJECTS.map(s =>
      `<option value="${s}" ${row?.elective_subject === s ? 'selected' : ''}>${s}</option>`).join('');
    const langOptions = FOREIGN_LANGUAGES.map(l =>
      `<option value="${l}" ${row?.elective_lang_detail === l ? 'selected' : ''}>${l}</option>`).join('');

    const isContractSelected = !row?.funding_source || row.funding_source.includes('фізичних') || row.funding_source === 'Контракт';

    const modal = openModal({
      title: row ? `Редагування заяви (ID: ${row.id})` : 'Створення заяви на вступ (ПВ)',
      primaryBtnText: 'ЗБЕРЕГТИ ЗАЯВУ',
      wide: true,
      bodyHtml: `
        <div class="inline-actions">
          <button type="button" class="btn small secondary" id="btn-goto-persons">+ Створити нову картку ФО</button>
        </div>
        <div class="form-grid">
          <label class="field">Фізична особа *
            <select name="person_id">
              <option value="">— оберіть особу —</option>
              ${pOptions}
            </select>
          </label>
          <label class="field">Категорія учасника проєкту (1–9) *
            <select name="category_code">${cOptions}</select>
          </label>
          <label class="field">Освітня програма *
            <select name="study_plan_id">${spOptions || '<option value="">— програми відсутні —</option>'}</select>
          </label>
          <label class="field">Форма підготовки *
            <select name="study_form">
              <option value="Денна" ${row?.study_form === 'Денна' ? 'selected' : ''}>Денна</option>
              <option value="Дистанційна" ${row?.study_form === 'Дистанційна' ? 'selected' : ''}>Дистанційна</option>
            </select>
          </label>
          <label class="field">Джерело фінансування *
            <select name="funding_source">
              <option value="Кошти фізичних та/або юридичних осіб" ${isContractSelected ? 'selected' : ''}>Кошти фізичних та/або юридичних осіб</option>
              <option value="Кошти державного бюджету" ${!isContractSelected ? 'selected' : ''}>Кошти державного бюджету</option>
            </select>
          </label>
          <label class="field">Хвиля зарахування *
            <select name="enrollment_wave">
              <option value="До 1 грудня" ${row?.enrollment_wave === 'До 1 грудня' ? 'selected' : ''}>До 1 грудня</option>
              <option value="До 1 березня" ${row?.enrollment_wave === 'До 1 березня' ? 'selected' : ''}>До 1 березня</option>
            </select>
          </label>
          <label class="field">4-й предмет на вибір *
            <select name="elective_subject">${subjOptions}</select>
          </label>
          <label class="field" id="lang-wrap" style="display:${row?.elective_subject === 'Іноземна мова' ? 'block' : 'none'};">Конкретна іноземна мова *
            <select name="elective_lang_detail">${langOptions}</select>
          </label>
        </div>
        <label class="checkbox-inline"><input type="checkbox" name="needs_dormitory" ${row?.needs_dormitory ? 'checked' : ''}> Потребує гуртожиток</label>
        <div class="warn-note">
          <label class="checkbox-inline" style="margin:0;">
            <input type="checkbox" name="eligibility_checked" ${row?.eligibility_checked ? 'checked' : ''}>
            <b>Підтвердження п. 12 Постанови № 1628:</b> особа раніше не навчалася на ПВ та не здобувала вищу освіту.
          </label>
        </div>
        <div id="student-check-msg"></div>
        <p class="error" id="app-form-error"></p>
      `,
      async onPrimaryClick(m) {
        const val = name => m.querySelector(`[name="${name}"]`)?.value.trim() || '';
        const errEl = m.querySelector('#app-form-error');
        const person_id = val('person_id');
        const eligibility_checked = m.querySelector('[name="eligibility_checked"]').checked;
        const elective_subject = val('elective_subject');
        const elective_lang_detail = elective_subject === 'Іноземна мова' ? val('elective_lang_detail') : null;

        if (!person_id) { errEl.textContent = 'Оберіть фізичну особу.'; return false; }
        if (!eligibility_checked) { errEl.textContent = 'Необхідно підтвердити обмеження за п. 12 Постанови № 1628.'; return false; }

        // Автоматична перевірка в БД students_pv
        if (!row) {
          const { data: existing } = await supabase.from('students_pv').select('id, status').eq('person_id', person_id);
          if (existing && existing.length > 0) {
            errEl.textContent = `Увага! Особа вже має активну картку слухача ПВ (ID: ${existing[0].id}). Повторне зарахування заборонено (п. 12).`;
            return false;
          }
        }

        const payload = {
          person_id: Number(person_id),
          category_code: Number(val('category_code')) || null,
          study_plan_id: Number(val('study_plan_id')) || null,
          study_form: val('study_form'),
          funding_source: val('funding_source'),
          enrollment_wave: val('enrollment_wave'),
          elective_subject,
          elective_lang_detail,
          needs_dormitory: m.querySelector('[name="needs_dormitory"]').checked,
          eligibility_checked: true,
          status: row ? row.status : 'Зареєстровано'
        };

        if (row) {
          await updateRow('applications', row.id, payload);
          await logAudit('UPDATE_APP', row.id, 'Оновлено заяву на вступ');
        } else {
          const created = await insertRow('applications', payload);
          await logAudit('CREATE_APP', created.id, `Створено заяву для особи ID ${person_id}`);
        }
        await loadData();
        draw();
      }
    });

    modal.querySelector('#btn-goto-persons').addEventListener('click', () => {
      modal.remove();
      window.location.hash = '#persons';
    });

    const subjSel = modal.querySelector('[name="elective_subject"]');
    const langWrap = modal.querySelector('#lang-wrap');
    subjSel.addEventListener('change', () => {
      langWrap.style.display = subjSel.value === 'Іноземна мова' ? 'block' : 'none';
    });

    const personSel = modal.querySelector('[name="person_id"]');
    const checkMsg = modal.querySelector('#student-check-msg');
    personSel.addEventListener('change', async () => {
      checkMsg.innerHTML = '';
      if (!personSel.value) return;
      const { data: existing } = await supabase.from('students_pv').select('id').eq('person_id', personSel.value);
      if (existing && existing.length > 0) {
        checkMsg.innerHTML = `<div class="warn-note" style="color:#d32f2f;">Знайдено існуючу картку слухача ПВ (ID: ${existing[0].id})!</div>`;
      }
    });
  }

  function openEnrollOrderModal(selected) {
    openModal({
      title: `Включити до наказу про зарахування (${selected.length} заяв)`,
      primaryBtnText: 'ПІДПИСАТИ КЕП ТА ВКЛЮЧИТИ',
      bodyHtml: `
        <label class="field">Номер наказу *<input name="order_number" placeholder="Наприклад: 125-ОД"></label>
        <label class="field">Дата наказу *<input type="date" name="order_date"></label>
        <label class="field">Хвиля зарахування *
          <select name="enrollment_wave">
            <option value="До 1 грудня">До 1 грудня</option>
            <option value="До 1 березня">До 1 березня</option>
          </select>
        </label>
        <p class="error"></p>
      `,
      onPrimaryClick(m) {
        const order_number = m.querySelector('[name="order_number"]').value.trim();
        const order_date = m.querySelector('[name="order_date"]').value;
        const enrollment_wave = m.querySelector('[name="enrollment_wave"]').value;
        if (!order_number || !order_date) {
          m.querySelector('.error').textContent = 'Вкажіть номер та дату наказу.';
          return false;
        }
        openKepModal(async signature => {
          for (const app of selected) {
            await updateRow('applications', app.id, {
              status: 'До наказу',
              order_number,
              order_date,
              enrollment_wave
            });
          }
          await logAudit('ENROLL_ORDER_KEP', order_number, `Включено ${selected.length} заяв до наказу №${order_number} від ${order_date}. КЕП: ${signature.provider}`, true);
          await loadData();
          draw();
        });
        return true;
      }
    });
  }

  function openBatchCreateStudentsModal(selected) {
    const validApps = selected.filter(a => a.status === 'До наказу');
    if (validApps.length === 0) {
      alert('Оберіть принаймні одну заяву у статусі «До наказу».');
      return;
    }

    openModal({
      title: `Пакетне створення карток слухачів 0 курсу (${validApps.length} осіб)`,
      primaryBtnText: 'СТВОРИТИ КАРТКИ',
      bodyHtml: `
        <div class="info-note">Буде створено карток в <b>students_pv</b>: ${validApps.length}. Для категорій 1–4 на денній формі за кошти фізичних та/або юридичних осіб автоматично генерується запис гранту в <b>grants_finances</b>.</div>
        <label class="field">Код навчальної групи *<input name="group_code" placeholder="ПВ-2026-1"></label>
        <label class="field">Дата старту навчання *<input type="date" name="study_start_date"></label>
        <label class="field">Планова дата завершення навчання *<input type="date" name="planned_end_date"></label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const group_code = m.querySelector('[name="group_code"]').value.trim();
        const study_start_date = m.querySelector('[name="study_start_date"]').value;
        const planned_end_date = m.querySelector('[name="planned_end_date"]').value;
        if (!group_code || !study_start_date || !planned_end_date) {
          m.querySelector('.error').textContent = 'Заповніть код групи та дати навчання.';
          return false;
        }

        let createdStudents = 0;
        let createdGrants = 0;
        for (const app of validApps) {
          const sp = studyPlans.find(x => x.id === app.study_plan_id);
          const duration_months = Number(sp?.duration_months) || 6;

          const student = await insertRow('students_pv', {
            person_id: app.person_id,
            application_id: app.id,
            study_plan_id: app.study_plan_id,
            category_code: app.category_code,
            status: 'Навчається',
            group_code,
            study_form: app.study_form,
            funding_source: app.funding_source,
            duration_months,
            study_start_date,
            planned_end_date
          });
          createdStudents++;

          const catCode = Number(app.category_code);
          if (catCode >= 1 && catCode <= 4 && app.study_form === 'Денна' && app.funding_source?.includes('фізичних')) {
            const monthlyRate = 3000;
            const totalAmount = monthlyRate * duration_months;
            const aidEligible = catCode === 1 || catCode === 2;
            await insertRow('grants_finances', {
              student_id: student.id,
              grant_monthly_rate: monthlyRate,
              grant_total_amount: totalAmount,
              diia_status: 'Очікує сертифікат Дії',
              consumer_aid_eligible: aidEligible,
              consumer_aid_monthly: aidEligible ? 1000 : 0
            });
            createdGrants++;
          }
        }
        await logAudit('BATCH_CREATE_STUDENTS', group_code, `Створено ${createdStudents} карток слухачів та ${createdGrants} записів грантів.`);
        alert(`Успішно створено ${createdStudents} карток слухачів 0 курсу та ${createdGrants} записів грантів (ПФВ).`);
        await loadData();
        draw();
      }
    });
  }

  function draw() {
    const pMap = new Map(persons.map(p => [p.id, p]));
    const spMap = new Map(studyPlans.map(sp => [sp.id, sp.plan_name]));

    const pool = apps.filter(a => {
      if (hideInactive && a.status === 'Відмова') return false;
      if (route === 'contracts' && !a.funding_source?.includes('фізичних')) return false;
      return true;
    });

    const steps = APP_STATUSES.map((label, i) => ({
      label,
      count: i === 0 ? pool.length : pool.filter(a => a.status === label).length
    }));

    const rows = pool.filter(a => activeStep === 0 || a.status === APP_STATUSES[activeStep]);

    const setStatus = async (selected, status) => {
      for (const a of selected) await updateRow('applications', a.id, { status });
      await loadData();
      draw();
    };

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const stepper = renderStepper(steps, activeStep, i => { activeStep = i; draw(); });

    const table = renderEdeboTable({
      title: pageTitle,
      columns: [
        { key: 'id', label: 'ID' },
        { key: 'person_id', label: 'ПІБ вступника', render: r => {
          const p = pMap.get(r.person_id);
          return `<button type="button" class="person-link" data-person-id="${escapeHtml(r.person_id)}">${escapeHtml(personName(p))}</button>`;
        }},
        { key: 'category_code', label: 'Кат.' },
        { key: 'study_plan_id', label: 'Освітня програма', render: r => escapeHtml(spMap.get(r.study_plan_id) || '—') },
        { key: 'study_form', label: 'Форма' },
        { key: 'funding_source', label: 'Фінанс.' },
        { key: 'enrollment_wave', label: 'Хвиля' },
        { key: 'status', label: 'Статус', render: r =>
          `<span class="status-icon ${r.status === 'Відмова' ? 'off' : ''}">${r.status === 'Відмова' ? '–' : '✓'}</span>${escapeHtml(r.status)}` }
      ],
      rows,
      hideInactive,
      onToggleInactive: v => { hideInactive = v; draw(); },
      actions: [
        { label: 'Створити заяву', onClick: () => openApplicationModal() },
        { label: 'Редагувати заяву', min: 1, max: 1, onClick: ([r]) => openApplicationModal(r) },
        { label: 'Перевести у «Допущено»', min: 1, onClick: sel => setStatus(sel, 'Допущено') },
        { label: 'Перевести у «Рекомендовано»', min: 1, onClick: sel => setStatus(sel, 'Рекомендовано') },
        { label: 'Включити до наказу про зарахування (КЕП)', min: 1, onClick: sel => openEnrollOrderModal(sel) },
        { label: 'Створити картки слухачів 0 курсу', min: 1, onClick: sel => openBatchCreateStudentsModal(sel) },
        { label: 'Відмова', min: 1, onClick: sel => setStatus(sel, 'Відмова') }
      ]
    });

    workspace.replaceChildren(titleEl, stepper, table);
    bindPersonLinks(workspace);
  }

  await loadData();
  draw();
}
