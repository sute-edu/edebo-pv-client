import { supabase, insertRow, updateRow } from './supabase-client.js';
import { escapeHtml, renderStepper, renderEdeboTable, openModal, openKepModal, bindPersonLinks, openPersonCardModal } from './ui-components.js';
import { openPersonFormModal } from './module-persons.js';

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

function statusBadge(flag) {
  return `<span class="status-icon ${flag ? '' : 'off'}">${flag ? '✓' : '–'}</span>`;
}

async function logAudit(moduleName, actionType, recordId, newValue, kepUsed = false) {
  try {
    await insertRow('audit_logs', {
      module_name: moduleName,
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

export async function renderAdmissionsModule(workspace, route) {
  const pageTitle = route === 'contracts'
    ? 'Контракти та оплата'
    : 'Заяви на вступ';

  let apps = [];
  let persons = [];
  let categories = [];
  let privs = [];
  let studyPlans = [];
  let students = [];
  let activeStep = 0;
  let hideInactive = true;

  async function loadData() {
    const [aRes, pRes, cRes, prRes, spRes, sRes] = await Promise.all([
      supabase.from('applications').select('*').order('id', { ascending: false }),
      supabase.from('physical_persons').select('*').order('last_name'),
      supabase.from('ref_project_categories').select('*').order('code'),
      supabase.from('privileged_categories').select('*, ref_project_categories(code, short_name, eligible_for_grant)'),
      supabase.from('study_plans').select('*').order('plan_name'),
      supabase.from('students_pv').select('id, person_id, application_id')
    ]);
    if (aRes.error) throw aRes.error;
    apps = aRes.data || [];
    persons = pRes.data || [];
    categories = cRes.data || [];
    privs = prRes.data || [];
    studyPlans = spRes.data || [];
    students = sRes.data || [];
  }

  function hasStudentCard(app) {
    return students.some(s =>
      Number(s.application_id) === Number(app.id) ||
      Number(s.person_id) === Number(app.person_id)
    );
  }

  function getConfirmedPrivsForPerson(personId) {
    return privs.filter(pr =>
      Number(pr.person_id) === Number(personId) &&
      pr.is_confirmed === true
    );
  }

  function hasConfirmedGrantPrivilege(personId, categoryCode) {
    const code = Number(categoryCode);
    if (code < 1 || code > 4) return false;
    return privs.some(pr =>
      Number(pr.person_id) === Number(personId) &&
      Number(pr.category_code) === code &&
      pr.is_confirmed === true
    );
  }

  function openApplicationModal(row = null, draftState = null) {
    const state = draftState || row || {};
    const pOptions = persons.map(p =>
      `<option value="${escapeHtml(p.id)}" ${Number(state.person_id) === Number(p.id) ? 'selected' : ''}>[${p.id}] ${escapeHtml(personName(p))} (${escapeHtml(p.rnokpp || p.id_doc_number || '')})</option>`).join('');
    const spOptions = studyPlans.map(sp =>
      `<option value="${escapeHtml(sp.id)}" ${Number(state.study_plan_id) === Number(sp.id) ? 'selected' : ''}>${escapeHtml(sp.plan_name)} (${escapeHtml(sp.duration_months)} міс.)</option>`).join('');
    const subjOptions = FOURTH_SUBJECTS.map(s =>
      `<option value="${s}" ${state.elective_subject === s ? 'selected' : ''}>${s}</option>`).join('');
    const langOptions = FOREIGN_LANGUAGES.map(l =>
      `<option value="${l}" ${state.elective_lang_detail === l ? 'selected' : ''}>${l}</option>`).join('');

    const isContractSelected = !state.funding_source || state.funding_source.includes('фізичних') || state.funding_source === 'Контракт';

    const modal = openModal({
      title: row ? `Редагування заяви (ID: ${row.id})` : 'Створення заяви на вступ (ПВ)',
      primaryBtnText: 'ЗБЕРЕГТИ ЗАЯВУ',
      wide: true,
      bodyHtml: `
        <div class="inline-actions">
          <button type="button" class="btn small secondary" id="btn-goto-persons">+ Створити нову картку ФО</button>
          <button type="button" class="btn small secondary" id="btn-open-person-card" style="display:none;">Відкрити картку ФО (пільги)</button>
        </div>
        <div class="form-grid">
          <label class="field">Фізична особа *
            <select name="person_id">
              <option value="">— оберіть особу —</option>
              ${pOptions}
            </select>
          </label>
          <label class="field">Категорія учасника проєкту (1–9) *
            <select name="category_code" disabled>
              <option value="">— спочатку оберіть особу —</option>
            </select>
          </label>
          <label class="field">Освітня програма *
            <select name="study_plan_id">${spOptions || '<option value="">— програми відсутні —</option>'}</select>
          </label>
          <label class="field">Форма підготовки *
            <select name="study_form">
              <option value="Денна" ${state.study_form === 'Денна' ? 'selected' : ''}>Денна</option>
              <option value="Дистанційна" ${state.study_form === 'Дистанційна' ? 'selected' : ''}>Дистанційна</option>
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
              <option value="До 1 грудня" ${state.enrollment_wave === 'До 1 грудня' ? 'selected' : ''}>До 1 грудня</option>
              <option value="До 1 березня" ${state.enrollment_wave === 'До 1 березня' ? 'selected' : ''}>До 1 березня</option>
            </select>
          </label>
          <label class="field">4-й предмет на вибір *
            <select name="elective_subject">${subjOptions}</select>
          </label>
          <label class="field" id="lang-wrap" style="display:${state.elective_subject === 'Іноземна мова' ? 'block' : 'none'};">Конкретна іноземна мова *
            <select name="elective_lang_detail">${langOptions}</select>
          </label>
        </div>
        <div id="priv-funding-hint"></div>
        <label class="checkbox-inline"><input type="checkbox" name="needs_dormitory" ${state.needs_dormitory ? 'checked' : ''}> Потребує гуртожиток</label>
        <div class="warn-note">
          <label class="checkbox-inline" style="margin:0;">
            <input type="checkbox" name="eligibility_checked" ${state.eligibility_checked ? 'checked' : ''}>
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
        const category_code = val('category_code');
        const eligibility_checked = m.querySelector('[name="eligibility_checked"]').checked;
        const elective_subject = val('elective_subject');
        const elective_lang_detail = elective_subject === 'Іноземна мова' ? val('elective_lang_detail') : null;

        if (!person_id) { errEl.textContent = 'Оберіть фізичну особу.'; return false; }
        if (!category_code) {
          errEl.textContent = 'У картці ФО відсутні підтверджені категорії учасника проєкту (п. 4 Постанови № 1628).';
          return false;
        }
        if (!eligibility_checked) { errEl.textContent = 'Необхідно підтвердити обмеження за п. 12 Постанови № 1628.'; return false; }

        if (!row) {
          const { data: existing } = await supabase.from('students_pv').select('id, status').eq('person_id', person_id);
          if (existing && existing.length > 0) {
            errEl.textContent = `Увага! Особа вже має активну картку слухача ПВ (ID: ${existing[0].id}). Повторне зарахування заборонено (п. 12).`;
            return false;
          }
        }

        const payload = {
          person_id: Number(person_id),
          category_code: Number(category_code),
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
          await logAudit('applications', 'UPDATE_APP', row.id, 'Оновлено заяву на вступ');
        } else {
          const created = await insertRow('applications', payload);
          await logAudit('applications', 'CREATE_APP', created.id, `Створено заяву для особи ID ${person_id}`);
        }
        await loadData();
        draw();
      }
    });

    const personSel = modal.querySelector('[name="person_id"]');
    const catSel = modal.querySelector('[name="category_code"]');
    const fundingSel = modal.querySelector('[name="funding_source"]');
    const hintEl = modal.querySelector('#priv-funding-hint');
    const checkMsg = modal.querySelector('#student-check-msg');
    const btnOpenCard = modal.querySelector('#btn-open-person-card');

    const updateFundingHint = (catCode) => {
      const code = Number(catCode);
      if (!code) {
        hintEl.innerHTML = '';
        return;
      }
      if (code >= 1 && code <= 4) {
        fundingSel.value = 'Кошти фізичних та/або юридичних осіб';
        hintEl.innerHTML = '<div class="info-note">Категорії 1–4 мають право на державний грант (до 3000 грн/міс.) та споживчу допомогу при навчанні на денній формі за кошти фізосіб.</div>';
      } else {
        hintEl.innerHTML = '<div class="warn-note">Без права на державний грант (за рахунок коштів фізосіб/юросіб або держбюджету за наявності місць).</div>';
      }
    };

    const syncCategoriesForPerson = (preferredCode = null) => {
      const pid = personSel.value;
      btnOpenCard.style.display = pid ? 'inline-block' : 'none';
      if (!pid) {
        catSel.innerHTML = '<option value="">— спочатку оберіть особу —</option>';
        catSel.disabled = true;
        hintEl.innerHTML = '';
        return;
      }
      const confirmed = getConfirmedPrivsForPerson(pid);
      if (confirmed.length === 0) {
        catSel.innerHTML = '<option value="">— підтверджені пільги відсутні —</option>';
        catSel.disabled = true;
        hintEl.innerHTML = '<div class="warn-note" style="color:#d32f2f;">У картці ФО відсутні підтверджені категорії учасника проєкту (п. 4 Постанови № 1628). Відкрийте картку ФО для внесення й підтвердження.</div>';
        return;
      }
      catSel.disabled = false;
      catSel.innerHTML = confirmed.map(pr => {
        const code = pr.ref_project_categories?.code || pr.category_code;
        const name = pr.ref_project_categories?.short_name || '';
        const selected = preferredCode && Number(preferredCode) === Number(code) ? 'selected' : '';
        return `<option value="${escapeHtml(code)}" ${selected}>${escapeHtml(code)} — ${escapeHtml(name)}</option>`;
      }).join('');
      updateFundingHint(catSel.value);
    };

    syncCategoriesForPerson(state.category_code);

    const getDraft = () => {
      const val = name => modal.querySelector(`[name="${name}"]`)?.value.trim() || '';
      return {
        person_id: val('person_id'),
        category_code: val('category_code'),
        study_plan_id: val('study_plan_id'),
        study_form: val('study_form'),
        funding_source: val('funding_source'),
        enrollment_wave: val('enrollment_wave'),
        elective_subject: val('elective_subject'),
        elective_lang_detail: val('elective_lang_detail'),
        needs_dormitory: modal.querySelector('[name="needs_dormitory"]').checked,
        eligibility_checked: modal.querySelector('[name="eligibility_checked"]').checked
      };
    };

    // Безшовне створення картки ФО прямо з вікна заяви зі збереженням draftState
    modal.querySelector('#btn-goto-persons').addEventListener('click', () => {
      const savedDraft = getDraft();
      modal.remove();

      openPersonFormModal({
        row: null,
        categories,
        onSaved: async newPerson => {
          await loadData();
          savedDraft.person_id = newPerson.id;
          openApplicationModal(row, savedDraft);
        }
      });
    });

    btnOpenCard.addEventListener('click', () => {
      const pid = personSel.value;
      if (!pid) return;
      const savedDraft = getDraft();
      modal.remove();
      openPersonCardModal(pid, {
        onRefresh: async () => { await loadData(); }
      });
      // Користувач може закрити картку і повернутися до заяви, дані в БД вже оновлені
      void savedDraft;
    });

    catSel.addEventListener('change', () => updateFundingHint(catSel.value));

    const subjSel = modal.querySelector('[name="elective_subject"]');
    const langWrap = modal.querySelector('#lang-wrap');
    subjSel.addEventListener('change', () => {
      langWrap.style.display = subjSel.value === 'Іноземна мова' ? 'block' : 'none';
    });

    personSel.addEventListener('change', async () => {
      syncCategoriesForPerson();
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
          await logAudit('applications', 'ENROLL_ORDER_KEP', order_number, `Включено ${selected.length} заяв до наказу №${order_number} від ${order_date}. КЕП: ${signature.provider}`, true);
          await loadData();
          draw();
        });
        return true;
      }
    });
  }

  function openBatchCreateStudentsModal(selected) {
    const orderApps = selected.filter(a => a.status === 'До наказу');
    if (orderApps.length === 0) {
      alert('Оберіть принаймні одну заяву у статусі «До наказу».');
      return;
    }

    const withoutCards = orderApps.filter(a => !hasStudentCard(a));
    if (withoutCards.length === 0) {
      alert('Для всіх обраних заяв картки слухачів у students_pv уже створені. Дублювання заблоковано.');
      return;
    }

    const skippedCount = orderApps.length - withoutCards.length;

    openModal({
      title: `Пакетне створення карток слухачів 0 курсу (${withoutCards.length} осіб)`,
      primaryBtnText: 'СТВОРИТИ КАРТКИ',
      bodyHtml: `
        <div class="info-note">Буде створено карток в <b>students_pv</b>: ${withoutCards.length}.${skippedCount ? ` (Пропущено вже існуючих: ${skippedCount}).` : ''} Для категорій 1–4 (із підтвердженою пільгою <code>is_confirmed = true</code>) на денній формі за кошти фізичних та/або юридичних осіб автоматично генерується запис гранту в <b>grants_finances</b>.</div>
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
        for (const app of withoutCards) {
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
          if (
            app.study_form === 'Денна' &&
            app.funding_source?.includes('фізичних') &&
            hasConfirmedGrantPrivilege(app.person_id, catCode)
          ) {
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
        await logAudit('applications', 'BATCH_CREATE_STUDENTS', group_code, `Створено ${createdStudents} карток слухачів та ${createdGrants} записів грантів.`);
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
        { key: 'skz', label: 'СКЗ', render: r => statusBadge(hasStudentCard(r)) },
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
          `${statusBadge(r.status !== 'Відмова')}${escapeHtml(r.status)}` }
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
    bindPersonLinks(workspace, { onRefresh: async () => { await loadData(); draw(); } });
  }

  await loadData();
  draw();
}

/**
 * Повноцінний модуль «Накази про зарахування» (#orders)
 * за логікою Розділу 3.8 Керівництва ЄДЕБО (таблиця enrollment_orders).
 */
export async function renderOrdersModule(workspace) {
  const pageTitle = 'Накази про зарахування';
  let orders = [];
  let apps = [];
  let persons = [];
  let privs = [];
  let studyPlans = [];
  let students = [];
  let hideInactive = true;

  async function loadData() {
    const [oRes, aRes, pRes, prRes, spRes, sRes] = await Promise.all([
      supabase.from('enrollment_orders').select('*').order('id', { ascending: false }),
      supabase.from('applications').select('*').order('id', { ascending: false }),
      supabase.from('physical_persons').select('*').order('last_name'),
      supabase.from('privileged_categories').select('person_id, category_code, is_confirmed'),
      supabase.from('study_plans').select('*').order('plan_name'),
      supabase.from('students_pv').select('id, person_id, application_id')
    ]);
    if (oRes.error) throw oRes.error;
    orders = oRes.data || [];
    apps = aRes.data || [];
    persons = pRes.data || [];
    privs = prRes.data || [];
    studyPlans = spRes.data || [];
    students = sRes.data || [];
  }

  function hasConfirmedGrantPrivilege(personId, categoryCode) {
    const code = Number(categoryCode);
    if (code < 1 || code > 4) return false;
    return privs.some(pr =>
      Number(pr.person_id) === Number(personId) &&
      Number(pr.category_code) === code &&
      pr.is_confirmed === true
    );
  }

  function getOrderApps(order) {
    return apps.filter(a => a.order_number && a.order_number === order.order_number);
  }

  function openCreateOrderModal() {
    openModal({
      title: 'Створити наказ про зарахування',
      primaryBtnText: 'СТВОРИТИ НАКАЗ',
      wide: true,
      bodyHtml: `
        <div class="form-grid">
          <label class="field">Номер наказу *<input name="order_number" placeholder="Наприклад: 125-ОД"></label>
          <label class="field">Дата наказу *<input type="date" name="order_date"></label>
          <label class="field">Номер протоколу ПК *<input name="protocol_number" placeholder="Протокол № 12"></label>
          <label class="field">Дата протоколу *<input type="date" name="protocol_date"></label>
          <label class="field">Дата зарахування *<input type="date" name="enrollment_date"></label>
          <label class="field">Хвиля зарахування *
            <select name="enrollment_wave">
              <option value="До 1 грудня">До 1 грудня</option>
              <option value="До 1 березня">До 1 березня</option>
            </select>
          </label>
          <label class="field">Джерело фінансування *
            <select name="funding_source">
              <option value="Кошти фізичних та/або юридичних осіб">Кошти фізичних та/або юридичних осіб</option>
              <option value="Кошти державного бюджету">Кошти державного бюджету</option>
            </select>
          </label>
          <label class="field">Форма навчання *
            <select name="study_form">
              <option value="Денна">Денна</option>
              <option value="Дистанційна">Дистанційна</option>
            </select>
          </label>
          <label class="field">Посада керівника<input name="rector_position" value="Ректор"></label>
          <label class="field">ПІБ керівника<input name="rector_name" placeholder="Мазаракі А. А."></label>
          <label class="field">Місто<input name="city" value="Київ"></label>
        </div>
        <p class="error" id="order-form-error"></p>
      `,
      async onPrimaryClick(m) {
        const val = name => m.querySelector(`[name="${name}"]`)?.value.trim() || '';
        const errEl = m.querySelector('#order-form-error');
        const order_number = val('order_number');
        const order_date = val('order_date');
        const protocol_number = val('protocol_number');
        const protocol_date = val('protocol_date');
        const enrollment_date = val('enrollment_date');

        if (!order_number || !order_date || !protocol_number || !protocol_date || !enrollment_date) {
          errEl.textContent = 'Заповніть усі обов’язкові поля (позначені *).';
          return false;
        }

        const created = await insertRow('enrollment_orders', {
          order_number,
          order_date,
          protocol_number,
          protocol_date,
          enrollment_date,
          enrollment_wave: val('enrollment_wave'),
          funding_source: val('funding_source'),
          study_form: val('study_form'),
          rector_position: val('rector_position') || 'Ректор',
          rector_name: val('rector_name') || '',
          city: val('city') || 'Київ',
          kep_vo_signed: false,
          kep_rector_signed: false,
          cards_generated: false
        });
        await logAudit('enrollment_orders', 'CREATE_ORDER', created.id, `Створено наказ №${order_number} від ${order_date}`);
        await loadData();
        draw();
      }
    });
  }

  function openOrderDetailsModal(order) {
    const pMap = new Map(persons.map(p => [p.id, p]));
    const spMap = new Map(studyPlans.map(sp => [sp.id, sp.plan_name]));
    const includedApps = getOrderApps(order);
    const recommendedApps = apps.filter(a => a.status === 'Рекомендовано');
    const locked = Boolean(order.cards_generated);

    const includedRowsHtml = includedApps.map(a => `
      <tr>
        <td>${escapeHtml(a.id)}</td>
        <td><button type="button" class="person-link" data-person-id="${escapeHtml(a.person_id)}">${escapeHtml(personName(pMap.get(a.person_id)))}</button></td>
        <td>${escapeHtml(a.category_code || '—')}</td>
        <td>${escapeHtml(spMap.get(a.study_plan_id) || '—')}</td>
        <td>${escapeHtml(a.study_form || '—')}</td>
        <td>${locked ? '—' : `<button type="button" class="btn small secondary btn-remove-app" data-app-id="${escapeHtml(a.id)}">ВИЛУЧИТИ</button>`}</td>
      </tr>`).join('') || '<tr><td colspan="6">У наказі ще немає включених заяв</td></tr>';

    const addOptionsHtml = recommendedApps.map(a =>
      `<option value="${escapeHtml(a.id)}">[#${a.id}] ${escapeHtml(personName(pMap.get(a.person_id)))} — ${escapeHtml(spMap.get(a.study_plan_id) || '')}</option>`).join('');

    const modal = openModal({
      title: `Склад наказу № ${order.order_number} від ${order.order_date}`,
      primaryBtnText: 'ЗАКРИТИ',
      wide: true,
      bodyHtml: `
        ${locked ? '<div class="warn-note">Картки слухачів (СКЗ) вже сформовано. Редагування складу наказу заблоковано.</div>' : ''}
        <div class="card-section">
          <div class="card-section-title">Реквізити наказу</div>
          <div class="card-section-body">
            <table class="kv-table">
              <tr><th>Номер / Дата наказу</th><td><b>${escapeHtml(order.order_number)}</b> від ${escapeHtml(order.order_date)}</td></tr>
              <tr><th>Протокол ПК</th><td>№ ${escapeHtml(order.protocol_number || '—')} від ${escapeHtml(order.protocol_date || '—')}</td></tr>
              <tr><th>Дата зарахування / Хвиля</th><td>${escapeHtml(order.enrollment_date || '—')} (${escapeHtml(order.enrollment_wave || '—')})</td></tr>
              <tr><th>Фінансування / Форма</th><td>${escapeHtml(order.funding_source || '—')} / ${escapeHtml(order.study_form || '—')}</td></tr>
              <tr><th>Керівник / Місто</th><td>${escapeHtml(order.rector_position || 'Ректор')} ${escapeHtml(order.rector_name || '—')}, м. ${escapeHtml(order.city || 'Київ')}</td></tr>
              <tr><th>Підписи та СКЗ</th><td>КЕП ВО: ${statusBadge(order.kep_vo_signed)} &nbsp; КЕП Керівника: ${statusBadge(order.kep_rector_signed)} &nbsp; СКЗ: ${statusBadge(order.cards_generated)}</td></tr>
            </table>
          </div>
        </div>
        ${!locked ? `
        <div class="card-section">
          <div class="card-section-title">Додати заяву у статусі «Рекомендовано»</div>
          <div class="card-section-body" style="display:flex;gap:8px;align-items:center;">
            <select id="sel-add-app" style="flex:1;padding:4px;border:1px solid #bdbdbd;">
              <option value="">— оберіть рекомендовану заяву —</option>
              ${addOptionsHtml}
            </select>
            <button type="button" class="btn small" id="btn-add-app">ДОДАТИ ДО НАКАЗУ</button>
          </div>
        </div>` : ''}
        <div class="card-section">
          <div class="card-section-title">Включені заяви (${includedApps.length})</div>
          <div class="card-section-body">
            <table>
              <thead><tr><th>ID</th><th>ПІБ особи</th><th>Кат.</th><th>Освітня програма</th><th>Форма</th><th>Дія</th></tr></thead>
              <tbody>${includedRowsHtml}</tbody>
            </table>
          </div>
        </div>
      `
    });

    bindPersonLinks(modal, { onRefresh: async () => { await loadData(); draw(); } });

    if (!locked) {
      const btnAdd = modal.querySelector('#btn-add-app');
      btnAdd?.addEventListener('click', async () => {
        const appId = modal.querySelector('#sel-add-app').value;
        if (!appId) { alert('Оберіть заяву зі списку.'); return; }
        await updateRow('applications', Number(appId), {
          status: 'До наказу',
          order_number: order.order_number,
          order_date: order.order_date,
          enrollment_wave: order.enrollment_wave
        });
        await logAudit('enrollment_orders', 'ADD_APP_TO_ORDER', order.id, `Додано заяву ID ${appId} до наказу №${order.order_number}`);
        await loadData();
        draw();
        openOrderDetailsModal(order);
      });

      modal.querySelectorAll('.btn-remove-app').forEach(btn => {
        btn.addEventListener('click', async () => {
          const appId = btn.dataset.appId;
          await updateRow('applications', Number(appId), {
            status: 'Рекомендовано',
            order_number: null,
            order_date: null
          });
          await logAudit('enrollment_orders', 'REMOVE_APP_FROM_ORDER', order.id, `Вилучено заяву ID ${appId} із наказу №${order.order_number}`);
          await loadData();
          draw();
          openOrderDetailsModal(order);
        });
      });
    }
  }

  function printOrderForm(order) {
    const pMap = new Map(persons.map(p => [p.id, p]));
    const spMap = new Map(studyPlans.map(sp => [sp.id, sp.plan_name]));
    const includedApps = getOrderApps(order);

    const rowsHtml = includedApps.map((a, idx) => {
      const p = pMap.get(a.person_id);
      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td>${escapeHtml(personName(p))}</td>
          <td>${escapeHtml(p?.rnokpp || 'Відмова')}</td>
          <td style="text-align:center;">${escapeHtml(a.category_code || '—')}</td>
          <td>${escapeHtml(spMap.get(a.study_plan_id) || '—')}</td>
          <td>${escapeHtml(a.study_form || '—')}</td>
          <td>${escapeHtml(a.funding_source || '—')}</td>
        </tr>`;
    }).join('') || '<tr><td colspan="7" style="text-align:center;">Список осіб порожній</td></tr>';

    const win = window.open('', '_blank', 'width=960,height=800');
    if (!win) {
      alert('Дозвольте спливаючі вікна у браузері для друку наказу.');
      return;
    }

    win.document.write(`<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Наказ № ${escapeHtml(order.order_number)} (Форма № Н-1.03.1)</title>
  <style>
    body { font-family: "Times New Roman", serif; font-size: 13pt; color: #000; margin: 25mm 20mm; line-height: 1.4; }
    .top-right { text-align: right; font-size: 10pt; margin-bottom: 18px; }
    .header { text-align: center; font-weight: bold; margin-bottom: 18px; }
    .meta { display: flex; justify-content: space-between; margin-bottom: 18px; }
    h3 { text-align: center; text-transform: uppercase; margin: 16px 0 10px; }
    p { text-indent: 12mm; text-align: justify; margin: 6px 0; }
    table { width: 100%; border-collapse: collapse; margin-top: 14px; font-size: 11pt; }
    th, td { border: 1px solid #000; padding: 4px 6px; }
    th { background: #f2f2f2; }
    .sign { display: flex; justify-content: space-between; margin-top: 32px; }
    @media print { .no-print { display: none; } }
  </style>
</head>
<body>
  <div class="no-print" style="margin-bottom:14px;text-align:right;">
    <button onclick="window.print()" style="padding:6px 14px;font-size:12pt;cursor:pointer;">ДРУКУВАТИ</button>
  </div>
  <div class="top-right">
    ЗАТВЕРДЖЕНО<br>
    Наказ Міністерства освіти і науки України<br>
    <b>Форма № Н-1.03.1</b>
  </div>
  <div class="header">
    МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>
    ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
    (Підготовче відділення «Відкритий шлях до вищої освіти»)
  </div>
  <h3>НАКАЗ</h3>
  <div class="meta">
    <span>м. ${escapeHtml(order.city || 'Київ')}</span>
    <span><b>${escapeHtml(order.order_date || '—')}</b></span>
    <span>№ <b>${escapeHtml(order.order_number || '—')}</b></span>
  </div>
  <p><b>Про зарахування слухачів підготовчого відділення (0 курс)</b></p>
  <p>Відповідно до Постанови Кабінету Міністрів України № 1628 та на підставі рішення приймальної комісії (протокол № ${escapeHtml(order.protocol_number || '—')} від ${escapeHtml(order.protocol_date || '—')})</p>
  <p><b>НАКАЗУЮ:</b></p>
  <p>Зарахувати слухачами підготовчого відділення з ${escapeHtml(order.enrollment_date || '—')} (хвиля зарахування: ${escapeHtml(order.enrollment_wave || '—')}, форма навчання: ${escapeHtml(order.study_form || '—')}, джерело фінансування: ${escapeHtml(order.funding_source || '—')}) осіб згідно з додатком до цього наказу (всього: ${includedApps.length} осіб).</p>
  <div class="sign">
    <span><b>${escapeHtml(order.rector_position || 'Ректор')}</b></span>
    <span>_____________________ / ${escapeHtml(order.rector_name || '______________')} /</span>
  </div>
  <h3 style="margin-top:34px;font-size:12pt;">Додаток до наказу № ${escapeHtml(order.order_number)} від ${escapeHtml(order.order_date)}</h3>
  <table>
    <thead>
      <tr>
        <th>№ з/п</th>
        <th>ПІБ слухача</th>
        <th>РНОКПП</th>
        <th>Кат.</th>
        <th>Освітня програма</th>
        <th>Форма</th>
        <th>Джерело фінансування</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body>
</html>`);
    win.document.close();
  }

  function openGenerateCardsFromOrderModal(order) {
    if (!order.kep_vo_signed || !order.kep_rector_signed) {
      alert('Формування карток слухачів (СКЗ) доступне лише після підписання наказу обома КЕП (КЕП ВО та КЕП Керівника).');
      return;
    }
    if (order.cards_generated) {
      alert('Для цього наказу картки слухачів (СКЗ) уже сформовано.');
      return;
    }

    const orderApps = getOrderApps(order);
    const withoutCards = orderApps.filter(a => !students.some(s =>
      Number(s.application_id) === Number(a.id) ||
      Number(s.person_id) === Number(a.person_id)
    ));

    if (withoutCards.length === 0) {
      alert('У наказі немає заяв без існуючих карток слухачів у students_pv.');
      return;
    }

    openModal({
      title: `Сформувати картки слухачів (СКЗ) — наказ № ${order.order_number}`,
      primaryBtnText: 'СФОРМУВАТИ КАРТКИ',
      bodyHtml: `
        <div class="info-note">Буде сформовано карток слухачів у <b>students_pv</b>: ${withoutCards.length}. Для категорій 1–4 (із підтвердженою пільгою <code>is_confirmed = true</code>) на денній формі за кошти фізичних та/або юридичних осіб автоматично створюються записи грантів у <b>grants_finances</b>.</div>
        <label class="field">Код навчальної групи *<input name="group_code" placeholder="ПВ-2026-1"></label>
        <label class="field">Дата старту навчання *<input type="date" name="study_start_date" value="${escapeHtml(order.enrollment_date || '')}"></label>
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
        for (const app of withoutCards) {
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
          if (
            app.study_form === 'Денна' &&
            app.funding_source?.includes('фізичних') &&
            hasConfirmedGrantPrivilege(app.person_id, catCode)
          ) {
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

        await updateRow('enrollment_orders', order.id, { cards_generated: true });
        await logAudit('enrollment_orders', 'GENERATE_SKZ', order.id, `Наказ №${order.order_number}: створено ${createdStudents} карток слухачів та ${createdGrants} записів грантів.`);
        alert(`СКЗ виконано: створено ${createdStudents} карток слухачів та ${createdGrants} записів грантів.`);
        await loadData();
        draw();
      }
    });
  }

  function draw() {
    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const table = renderEdeboTable({
      title: pageTitle,
      columns: [
        { key: 'id', label: 'ID' },
        { key: 'kep_vo_signed', label: 'КЕП ВО', render: r => statusBadge(r.kep_vo_signed) },
        { key: 'kep_rector_signed', label: 'КЕП Керівника', render: r => statusBadge(r.kep_rector_signed) },
        { key: 'cards_generated', label: 'СКЗ', render: r => statusBadge(r.cards_generated) },
        { key: 'order_number', label: 'Номер наказу' },
        { key: 'order_date', label: 'Дата наказу' },
        { key: 'enrollment_date', label: 'Дата зарахування' },
        { key: 'enrollment_wave', label: 'Хвиля' },
        { key: 'funding_source', label: 'Джерело фінансування' },
        { key: 'study_form', label: 'Форма' },
        { key: 'count', label: 'К-сть осіб', render: r => escapeHtml(getOrderApps(r).length) }
      ],
      rows: orders,
      hideInactive,
      onToggleInactive: v => { hideInactive = v; draw(); },
      actions: [
        { label: 'Створити наказ про зарахування', onClick: () => openCreateOrderModal() },
        { label: 'Редагувати / Переглянути склад наказу', min: 1, max: 1, onClick: ([o]) => openOrderDetailsModal(o) },
        { label: 'Накласти КЕП відповідальної особи (КЕП ВО)', min: 1, max: 1, onClick: ([o]) => {
          openKepModal(async signature => {
            await updateRow('enrollment_orders', o.id, { kep_vo_signed: true });
            await logAudit('enrollment_orders', 'KEP_VO_SIGN', o.id, `Підписано КЕП ВО. Провайдер: ${signature.provider}`, true);
            await loadData();
            draw();
          });
        }},
        { label: 'Накласти КЕП керівника та печатки ЗО', min: 1, max: 1, onClick: ([o]) => {
          openKepModal(async signature => {
            await updateRow('enrollment_orders', o.id, { kep_rector_signed: true });
            await logAudit('enrollment_orders', 'KEP_RECTOR_SIGN', o.id, `Підписано КЕП керівника. Провайдер: ${signature.provider}`, true);
            await loadData();
            draw();
          });
        }},
        { label: 'Друк наказу про зарахування (Форма № Н-1.03.1)', min: 1, max: 1, onClick: ([o]) => printOrderForm(o) },
        { label: 'Сформувати картки слухачів (СКЗ)', min: 1, max: 1, onClick: ([o]) => openGenerateCardsFromOrderModal(o) }
      ]
    });

    workspace.replaceChildren(titleEl, table);
  }

  await loadData();
  draw();
}
