import { supabase, insertRow, updateRow, deleteRow } from './supabase-client.js';
import { escapeHtml, renderStepper, renderEdeboTable, openModal, openKepModal, bindPersonLinks } from './ui-components.js';

const STUDENT_STEPS = [
  'Навчаються',
  'Відраховані',
  'Завершили навчання',
  'Усі картки'
];

const ATTENDANCE_STEPS = [
  'Усі на контролі',
  'Штатний режим (1–7 дн.)',
  'Попередження (8–10 дн.)',
  'Порушено строк (> 10 дн.)'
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

const EXPULSION_REASONS = [
  'за власним бажанням',
  'за невиконання вимог освітньої програми',
  'за порушення умов договору про навчання',
  'неприступлення до занять',
  'інша причина'
];

const CANCEL_REASONS = [
  'непочаток навчання без поважних причин протягом 10 календарних днів за п. 19 Постанови № 1628',
  'виявлення недостовірних даних у заяві',
  'помилкове включення до наказу'
];

function personName(p) {
  return p ? [p.last_name, p.first_name, p.middle_name].filter(Boolean).join(' ') : '—';
}

function statusBadge(flag) {
  return `<span class="status-icon ${flag ? '' : 'off'}">${flag ? '✓' : '–'}</span>`;
}

function formatDateUA(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

function addDaysToDateUA(dateStr, daysToAdd) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  d.setDate(d.getDate() + Number(daysToAdd || 0));
  return formatDateUA(d.toISOString());
}

function calcDaysSince(dateStr) {
  if (!dateStr) return 0;
  const start = new Date(dateStr);
  if (Number.isNaN(start.getTime())) return 0;
  start.setHours(0, 0, 0, 0);
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return Math.max(0, Math.floor((now - start) / 86400000));
}

function formatSubject(app) {
  if (!app || !app.elective_subject) return '—';
  if (app.elective_subject === 'Іноземна мова' && app.elective_lang_detail) {
    return `${app.elective_subject} (${app.elective_lang_detail})`;
  }
  return app.elective_subject;
}

function formatStatusLabel(status) {
  if (status === 'Навчається') return 'Зараховано';
  return status || '—';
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

async function addStatusHistory(payload) {
  try {
    await insertRow('student_status_history', {
      student_id: payload.student_id,
      status: payload.status,
      event_date: payload.event_date || new Date().toISOString().slice(0, 10),
      order_number: payload.order_number || null,
      order_date: payload.order_date || null,
      reason: payload.reason || null,
      notes: payload.notes || null,
      created_by: 'Ісіков Ярослав Андрійович'
    });
  } catch {
    // безпечний фолбек, якщо таблиця ще не створена
  }
}

async function safeFetchTable(table, orderBy = 'id', ascending = false) {
  try {
    const { data, error } = await supabase.from(table).select('*').order(orderBy, { ascending });
    if (error) return [];
    return data || [];
  } catch {
    return [];
  }
}

/**
 * Трирівнева кольорова індикація строків від study_start_date (п. 19 Постанови КМУ № 1628).
 */
function renderAttendanceBadge(student) {
  if (student.actual_attendance_started === true) {
    return '<span class="badge-valid">✓ Приступив</span>';
  }
  const days = calcDaysSince(student.study_start_date);
  if (days <= 7) {
    return `<span class="badge-valid">● Штатний контроль (${days}-й день, залиш. ${10 - days} дн.)</span>`;
  }
  if (days >= 8 && days <= 10) {
    return `<span class="badge-pending">⏳ Увага: граничний строк (${days}-й день, залиш. ${10 - days} дн.)</span>`;
  }
  return `<span class="badge-invalid">⚠ Порушено 10-денний строк (+${days - 10} дн., підлягає скасуванню)</span>`;
}

function openDocExportWindow(title, htmlContent, docFileName) {
  const win = window.open('', '_blank', 'width=1024,height=840');
  if (!win) {
    alert('Дозвольте спливаючі вікна у браузері для перегляду та друку документа.');
    return;
  }
  const safeName = docFileName.replace(/[^\w\u0400-\u04FF.-]+/g, '_');
  const toolbar = `
    <div class="no-print" style="position:sticky;top:0;z-index:100;background:#e0f7fa;border-bottom:1px solid #00acc1;padding:8px 14px;display:flex;gap:8px;justify-content:flex-end;font-family:Roboto,Arial,sans-serif;">
      <button type="button" onclick="window.print()" style="background:#00bcd4;color:#fff;border:0;padding:6px 14px;font-weight:bold;cursor:pointer;text-transform:uppercase;font-size:12px;">ДРУКУВАТИ / ЗБЕРЕГТИ PDF</button>
      <button type="button" id="btn-export-doc" style="background:#00acc1;color:#fff;border:0;padding:6px 14px;font-weight:bold;cursor:pointer;text-transform:uppercase;font-size:12px;">ЗАВАНТАЖИТИ .DOC</button>
      <button type="button" onclick="window.close()" style="background:#757575;color:#fff;border:0;padding:6px 14px;font-weight:bold;cursor:pointer;text-transform:uppercase;font-size:12px;">ЗАКРИТИ</button>
    </div>`;
  const script = `
    <script>
      document.getElementById('btn-export-doc').addEventListener('click', function () {
        var clone = document.documentElement.cloneNode(true);
        var tb = clone.querySelector('.no-print');
        if (tb) tb.remove();
        var sc = clone.querySelectorAll('script');
        sc.forEach(function (s) { s.remove(); });
        var docHtml = '<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">' + clone.innerHTML + '</html>';
        var blob = new Blob(['\\ufeff', docHtml], { type: 'application/msword;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = '${safeName}.doc';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      });
    <\/script>`;

  const finalHtml = htmlContent
    .replace('<body>', `<body>${toolbar}`)
    .replace('</body>', `${script}</body>`);

  win.document.open();
  win.document.write(finalHtml);
  win.document.close();
  win.document.title = title;
}

/**
 * Спільна модалка скасування запису про зарахування з накладанням КЕП.
 */
function openCancelEnrollmentModal(student, person, presetReason, onDone) {
  const optionsHtml = CANCEL_REASONS.map(r =>
    `<option value="${escapeHtml(r)}" ${r === presetReason ? 'selected' : ''}>${escapeHtml(r)}</option>`
  ).join('');

  openModal({
    title: `Скасування запису про зарахування (КЕП) — Картка ID: ${student.id}`,
    primaryBtnText: 'ПІДПИСАТИ КЕП ТА СКАСУВАТИ',
    bodyHtml: `
      <div class="warn-note">
        Слухач: <b>${escapeHtml(personName(person))}</b> (ID ФО: ${escapeHtml(student.person_id)}).<br>
        Після накладання КЕП картка перейде у статус <b>«Скасовано»</b>.
      </div>
      <label class="field">Причина скасування *
        <select name="cancel_reason">${optionsHtml}</select>
      </label>
      <label class="field">Додатковий коментар
        <input name="cancel_notes" placeholder="Номер службової записки / акта">
      </label>
      <p class="error"></p>
    `,
    onPrimaryClick(m) {
      const cancel_reason = m.querySelector('[name="cancel_reason"]').value;
      const cancel_notes = m.querySelector('[name="cancel_notes"]').value.trim();
      const today = new Date().toISOString().slice(0, 10);

      openKepModal(async signature => {
        await updateRow('students_pv', student.id, {
          status: 'Скасовано',
          status_date: today,
          cancel_reason
        });
        await addStatusHistory({
          student_id: student.id,
          status: 'Скасовано',
          event_date: today,
          reason: cancel_reason,
          notes: `${cancel_notes ? cancel_notes + '. ' : ''}КЕП: ${signature.provider}`
        });
        await logAudit(
          'students_pv',
          'CANCEL_ENROLLMENT_KEP',
          student.id,
          `Скасовано зарахування картки ID ${student.id}. Причина: ${cancel_reason}. КЕП: ${signature.provider}`,
          true
        );
        if (onDone) await onDone();
      });
      return true;
    }
  });
}

/**
 * Підмодуль 1. «Картки слухачів 0 курсу» (#students)
 */
export async function renderStudentsModule(workspace) {
  const pageTitle = 'Картки слухачів 0 курсу';
  let students = [];
  let persons = [];
  let apps = [];
  let studyPlans = [];
  let groups = [];
  let grants = [];
  let historyList = [];

  let activeStep = 0; // 0: Навчаються
  let hideInactive = true;
  let searchQuery = '';
  let groupFilter = 'ALL';

  async function loadData() {
    const [sRes, pRes, aRes, spRes, gData, grData, hData] = await Promise.all([
      supabase.from('students_pv').select('*').order('id', { ascending: false }),
      supabase.from('physical_persons').select('*').order('last_name'),
      supabase.from('applications').select('*'),
      supabase.from('study_plans').select('*').order('plan_name'),
      safeFetchTable('study_groups', 'group_code', true),
      safeFetchTable('grants_finances', 'id', false),
      safeFetchTable('student_status_history', 'id', true)
    ]);
    if (sRes.error) throw sRes.error;
    students = sRes.data || [];
    persons = pRes.data || [];
    apps = aRes.data || [];
    studyPlans = spRes.data || [];
    groups = gData;
    grants = grData;
    historyList = hData;
  }

  function openStudentCardModal(student) {
    const p = persons.find(x => Number(x.id) === Number(student.person_id)) || {};
    const app = apps.find(x => Number(x.id) === Number(student.application_id)) || {};
    const sp = studyPlans.find(x => Number(x.id) === Number(student.study_plan_id)) || {};
    const grant = grants.find(x => Number(x.student_id) === Number(student.id));
    const stuHistory = historyList.filter(h => Number(h.student_id) === Number(student.id));

    const historyRows = [
      `<tr>
        <td>${escapeHtml(formatDateUA(student.study_start_date))}</td>
        <td><b>Зараховано</b></td>
        <td>${escapeHtml(app.order_number ? `№ ${app.order_number}` : '—')}</td>
        <td>Зарахування на підготовче відділення (${escapeHtml(app.enrollment_wave || '—')})</td>
      </tr>`,
      ...stuHistory.map(h => `
        <tr>
          <td>${escapeHtml(formatDateUA(h.event_date || h.created_at))}</td>
          <td><b>${escapeHtml(h.status || '—')}</b></td>
          <td>${escapeHtml(h.order_number ? `№ ${h.order_number}${h.order_date ? ` від ${formatDateUA(h.order_date)}` : ''}` : '—')}</td>
          <td>${escapeHtml([h.reason, h.notes].filter(Boolean).join('; ') || '—')}</td>
        </tr>`)
    ].join('');

    openModal({
      title: `Картка слухача (ID: ${student.id}) — ${personName(p)}`,
      primaryBtnText: 'ЗАКРИТИ',
      wide: true,
      bodyHtml: `
        <div class="card-section">
          <div class="card-section-title">1. Основні параметри навчання</div>
          <div class="card-section-body">
            <table class="kv-table">
              <tr><th>ПІБ слухача / ID ФО</th><td><b>${escapeHtml(personName(p))}</b> (ID ФО: ${escapeHtml(student.person_id)})</td></tr>
              <tr><th>Статус навчання</th><td>${statusBadge(student.status === 'Навчається')}${escapeHtml(formatStatusLabel(student.status))} (дата: ${escapeHtml(formatDateUA(student.status_date || student.study_start_date))})</td></tr>
              <tr><th>Навчальна група</th><td>${student.group_code ? escapeHtml(student.group_code) : '<span style="color:#d32f2f;">— не призначено</span>'}</td></tr>
              <tr><th>Освітня програма / Форма</th><td>${escapeHtml(sp.plan_name || '—')} (${escapeHtml(student.study_form || '—')})</td></tr>
              <tr><th>Період навчання</th><td>${escapeHtml(formatDateUA(student.study_start_date))} — ${escapeHtml(formatDateUA(student.planned_end_date))}</td></tr>
              <tr><th>Фінансування / Категорія</th><td>${escapeHtml(student.funding_source || '—')} | Кат. ${escapeHtml(student.category_code || '—')}</td></tr>
              <tr><th>Контроль 10 днів</th><td>${renderAttendanceBadge(student)}${student.attendance_started_date ? ` (дата початку: ${escapeHtml(formatDateUA(student.attendance_started_date))})` : ''}</td></tr>
            </table>
          </div>
        </div>
        <div class="card-section">
          <div class="card-section-title">2. Реквізити наказу про зарахування та 4-й предмет (із заяви)</div>
          <div class="card-section-body">
            <table class="kv-table">
              <tr><th>Заява / Наказ</th><td>ID заяви: ${escapeHtml(student.application_id || '—')} | Наказ: ${escapeHtml(app.order_number ? `№ ${app.order_number} від ${formatDateUA(app.order_date)}` : '—')}</td></tr>
              <tr><th>4-й предмет на вибір</th><td>${escapeHtml(formatSubject(app))}</td></tr>
            </table>
          </div>
        </div>
        <div class="card-section">
          <div class="card-section-title">3. Державний грант та споживча допомога (ПФВ)</div>
          <div class="card-section-body">
            ${grant ? `
              <table class="kv-table">
                <tr><th>Статус сертифіката «Дія»</th><td><b>${escapeHtml(grant.diia_status || '—')}</b></td></tr>
                <tr><th>Щомісячний / Загальний грант</th><td>${escapeHtml(grant.grant_monthly_rate || 0)} грн/міс. | Всього: <b>${escapeHtml(grant.grant_total_amount || 0)} грн</b></td></tr>
                <tr><th>Споживча допомога</th><td>${grant.consumer_aid_eligible ? `Так (${escapeHtml(grant.consumer_aid_monthly || 0)} грн/міс.)` : 'Ні'}</td></tr>
                <tr><th>Примітки ПФВ</th><td>${escapeHtml(grant.pfv_notes || '—')}</td></tr>
              </table>
            ` : '<p style="color:#616161;">Запис про державний грант відсутній.</p>'}
          </div>
        </div>
        <div class="card-section">
          <div class="card-section-title">4. Історія навчання</div>
          <div class="card-section-body">
            <table>
              <thead><tr><th>Дата</th><th>Статус / Подія</th><th>Наказ</th><th>Причина / Примітки</th></tr></thead>
              <tbody>${historyRows}</tbody>
            </table>
          </div>
        </div>
      `
    });
  }

  function ensureActiveStudents(selected) {
    const active = selected.filter(s => s.status === 'Навчається');
    if (active.length === 0) {
      alert('Ця дія доступна лише для слухачів у статусі «Навчається».');
      return null;
    }
    return active;
  }

  function openAssignGroupModal(selected) {
    const active = ensureActiveStudents(selected);
    if (!active) return;

    const groupOpts = groups.map(g =>
      `<option value="${escapeHtml(g.group_code)}">${escapeHtml(g.group_code)} — ${escapeHtml(g.group_name || '')} (${escapeHtml(g.study_form || '')})</option>`
    ).join('');

    const modal = openModal({
      title: `Встановити навчальну групу (${active.length} слухачів)`,
      primaryBtnText: 'ПРИЗНАЧИТИ ГРУПУ',
      bodyHtml: `
        <div class="inline-actions">
          <button type="button" class="btn small secondary" id="btn-goto-groups">+ Створити / переглянути групи</button>
        </div>
        <label class="field">Оберіть навчальну групу *
          <select name="group_code">
            <option value="">— оберіть групу —</option>
            ${groupOpts}
          </select>
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const group_code = m.querySelector('[name="group_code"]').value.trim();
        if (!group_code) {
          m.querySelector('.error').textContent = 'Оберіть навчальну групу зі списку.';
          return false;
        }
        for (const s of active) {
          await updateRow('students_pv', s.id, { group_code });
          await logAudit('students_pv', 'ASSIGN_GROUP', s.id, `Призначено групу ${group_code} слухачу ID ${s.id}`);
        }
        await loadData();
        draw();
      }
    });

    modal.querySelector('#btn-goto-groups').addEventListener('click', () => {
      modal.remove();
      window.location.hash = '#study-groups';
    });
  }

  function openConfirmAttendanceModal(selected) {
    const active = ensureActiveStudents(selected);
    if (!active) return;
    const today = new Date().toISOString().slice(0, 10);

    openModal({
      title: `Підтвердити початок навчання (${active.length} слухачів)`,
      primaryBtnText: 'ПІДТВЕРДИТИ',
      bodyHtml: `
        <div class="info-note">Знімає контроль 10-денного строку для обраних слухачів (<b>${active.length}</b>).</div>
        <label class="field">Дата фактичного початку занять *
          <input type="date" name="attendance_started_date" value="${today}">
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const dt = m.querySelector('[name="attendance_started_date"]').value;
        if (!dt) {
          m.querySelector('.error').textContent = 'Вкажіть дату фактичного початку занять.';
          return false;
        }
        for (const s of active) {
          await updateRow('students_pv', s.id, {
            actual_attendance_started: true,
            attendance_started_date: dt
          });
          await addStatusHistory({
            student_id: s.id,
            status: 'Початок занять підтверджено',
            event_date: dt,
            notes: 'Знято з контролю 10-денного строку'
          });
          await logAudit('students_pv', 'CONFIRM_ATTENDANCE', s.id, `Підтверджено початок навчання з ${dt}`);
        }
        await loadData();
        draw();
      }
    });
  }

  function openChangeEndDateModal(selected) {
    const active = ensureActiveStudents(selected);
    if (!active) return;

    openModal({
      title: `Змінити дату закінчення навчання (${active.length} слухачів)`,
      primaryBtnText: 'ЗБЕРЕГТИ',
      bodyHtml: `
        <label class="field">Нова планова дата завершення *
          <input type="date" name="planned_end_date" value="${escapeHtml(active[0]?.planned_end_date || '')}">
        </label>
        <label class="field">Номер наказу *<input name="end_date_order_number" placeholder="Наприклад: 42-ОД"></label>
        <label class="field">Дата наказу *<input type="date" name="end_date_order_date"></label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const planned_end_date = m.querySelector('[name="planned_end_date"]').value;
        const order_number = m.querySelector('[name="end_date_order_number"]').value.trim();
        const order_date = m.querySelector('[name="end_date_order_date"]').value;
        if (!planned_end_date || !order_number || !order_date) {
          m.querySelector('.error').textContent = 'Заповніть усі обов’язкові поля.';
          return false;
        }
        for (const s of active) {
          await updateRow('students_pv', s.id, {
            planned_end_date,
            end_date_order_number: order_number,
            end_date_order_date: order_date
          });
          await addStatusHistory({
            student_id: s.id,
            status: 'Зміна дати закінчення',
            event_date: planned_end_date,
            order_number,
            order_date,
            notes: `Нова планова дата завершення: ${formatDateUA(planned_end_date)}`
          });
          await logAudit('students_pv', 'CHANGE_END_DATE', s.id, `Змінено дату завершення на ${planned_end_date} (наказ № ${order_number})`);
        }
        await loadData();
        draw();
      }
    });
  }

  function openExpulsionModal(selected) {
    const active = ensureActiveStudents(selected);
    if (!active) return;
    const today = new Date().toISOString().slice(0, 10);
    const reasonOpts = EXPULSION_REASONS.map(r => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('');

    openModal({
      title: `Додати статус «Відрахування» (${active.length} слухачів)`,
      primaryBtnText: 'ВІДРАХУВАТИ',
      bodyHtml: `
        <div class="warn-note">Для слухачів із державним грантом (категорії 1–4) статус гранту автоматично зміниться на <b>«Припинено»</b>.</div>
        <label class="field">Дата відрахування *<input type="date" name="expulsion_date" value="${today}"></label>
        <label class="field">Номер наказу про відрахування *<input name="expulsion_order_number" placeholder="Наприклад: 78-К"></label>
        <label class="field">Дата наказу *<input type="date" name="expulsion_order_date" value="${today}"></label>
        <label class="field">Підстава відрахування (класифікатор ЄДЕБО) *
          <select name="expulsion_reason">${reasonOpts}</select>
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const expulsion_date = m.querySelector('[name="expulsion_date"]').value;
        const order_number = m.querySelector('[name="expulsion_order_number"]').value.trim();
        const order_date = m.querySelector('[name="expulsion_order_date"]').value;
        const expulsion_reason = m.querySelector('[name="expulsion_reason"]').value;
        if (!expulsion_date || !order_number || !order_date) {
          m.querySelector('.error').textContent = 'Заповніть дату, номер і дату наказу про відрахування.';
          return false;
        }
        for (const s of active) {
          await updateRow('students_pv', s.id, {
            status: 'Відраховано',
            status_date: expulsion_date,
            expulsion_date,
            expulsion_order_number: order_number,
            expulsion_reason
          });
          await addStatusHistory({
            student_id: s.id,
            status: 'Відраховано',
            event_date: expulsion_date,
            order_number,
            order_date,
            reason: expulsion_reason
          });
          const grant = grants.find(g => Number(g.student_id) === Number(s.id));
          if (grant) {
            await updateRow('grants_finances', grant.id, {
              diia_status: 'Припинено',
              pfv_notes: `Припинено (відрахування за наказом № ${order_number})`
            });
          }
          await logAudit('students_pv', 'EXPULSION', s.id, `Відраховано (наказ № ${order_number}, підстава: ${expulsion_reason})`);
        }
        await loadData();
        draw();
      }
    });
  }

  function openGraduationModal(selected) {
    const active = ensureActiveStudents(selected);
    if (!active) return;
    const today = new Date().toISOString().slice(0, 10);

    openModal({
      title: `Додати статус «Закінчення навчання» (${active.length} слухачів)`,
      primaryBtnText: 'ЗАВЕРШИТИ НАВЧАННЯ',
      bodyHtml: `
        <div class="info-note">Слухачів буде переведено у статус <b>«Завершено навчання»</b> для подальшого формування свідоцтв (+15 балів).</div>
        <label class="field">Дата закінчення навчання *<input type="date" name="end_date" value="${today}"></label>
        <label class="field">Номер наказу про випуск *<input name="order_number" placeholder="Наприклад: 190-В"></label>
        <label class="field">Дата наказу *<input type="date" name="order_date" value="${today}"></label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const end_date = m.querySelector('[name="end_date"]').value;
        const order_number = m.querySelector('[name="order_number"]').value.trim();
        const order_date = m.querySelector('[name="order_date"]').value;
        if (!end_date || !order_number || !order_date) {
          m.querySelector('.error').textContent = 'Заповніть усі обов’язкові поля.';
          return false;
        }
        for (const s of active) {
          await updateRow('students_pv', s.id, {
            status: 'Завершено навчання',
            status_date: end_date,
            planned_end_date: end_date,
            end_date_order_number: order_number,
            end_date_order_date: order_date
          });
          await addStatusHistory({
            student_id: s.id,
            status: 'Завершено навчання',
            event_date: end_date,
            order_number,
            order_date,
            notes: 'Успішне завершення підготовчого відділення'
          });
          await logAudit('students_pv', 'GRADUATION', s.id, `Завершено навчання (наказ № ${order_number})`);
        }
        await loadData();
        draw();
      }
    });
  }

  function draw() {
    const pMap = new Map(persons.map(p => [p.id, p]));
    const spMap = new Map(studyPlans.map(sp => [sp.id, sp.plan_name]));

    const steps = STUDENT_STEPS.map((label, i) => ({
      label,
      count: i === 0 ? students.filter(s => s.status === 'Навчається').length
        : i === 1 ? students.filter(s => s.status === 'Відраховано').length
        : i === 2 ? students.filter(s => s.status === 'Завершено навчання').length
        : students.length
    }));

    const q = searchQuery.trim().toLowerCase();
    const filtered = students.filter(s => {
      if (activeStep === 0 && s.status !== 'Навчається') return false;
      if (activeStep === 1 && s.status !== 'Відраховано') return false;
      if (activeStep === 2 && s.status !== 'Завершено навчання') return false;

      if (groupFilter === 'NONE' && s.group_code) return false;
      if (groupFilter !== 'ALL' && groupFilter !== 'NONE' && s.group_code !== groupFilter) return false;

      if (!q) return true;
      const p = pMap.get(s.person_id);
      const hay = `${s.id} ${s.person_id} ${personName(p)} ${p?.rnokpp || ''} ${s.group_code || ''}`.toLowerCase();
      return hay.includes(q);
    }).map(s => ({
      ...s,
      active: s.status !== 'Скасовано'
    }));

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const stepper = renderStepper(steps, activeStep, i => {
      activeStep = i;
      hideInactive = i !== 3;
      draw();
    });

    const groupOpts = groups.map(g =>
      `<option value="${escapeHtml(g.group_code)}" ${groupFilter === g.group_code ? 'selected' : ''}>${escapeHtml(g.group_code)}</option>`
    ).join('');

    const searchBar = document.createElement('div');
    searchBar.className = 'search-bar';
    searchBar.innerHTML = `
      <span>Пошук:</span>
      <input type="text" id="stu-search" placeholder="ПІБ, ID картки, ID ФО, РНОКПП або шифр групи..." value="${escapeHtml(searchQuery)}">
      <select id="stu-group-filter" style="padding:3px 6px;border:1px solid #bdbdbd;background:#fff;">
        <option value="ALL" ${groupFilter === 'ALL' ? 'selected' : ''}>Усі групи</option>
        <option value="NONE" ${groupFilter === 'NONE' ? 'selected' : ''}>— не призначено</option>
        ${groupOpts}
      </select>
      <button type="button" class="btn small secondary" id="btn-stu-clear">ОЧИСТИТИ</button>
    `;

    const table = renderEdeboTable({
      title: pageTitle,
      columns: [
        { key: 'id', label: 'ID картки', render: r =>
          `<button type="button" class="person-link btn-open-stu" data-stu-id="${escapeHtml(r.id)}">${escapeHtml(r.id)}</button>` },
        { key: 'status_date', label: 'Дата статусу', render: r => escapeHtml(formatDateUA(r.status_date || r.study_start_date)) },
        { key: 'status', label: 'Статус навчання', render: r =>
          `${statusBadge(r.status === 'Навчається')}${escapeHtml(formatStatusLabel(r.status))}` },
        { key: 'full_name', label: 'ПІБ слухача', render: r => {
          const p = pMap.get(r.person_id);
          return `<button type="button" class="person-link" data-person-id="${escapeHtml(r.person_id)}">${escapeHtml(personName(p))}</button>`;
        }},
        { key: 'person_id', label: 'ID ФО' },
        { key: 'group_code', label: 'Навчальна група', render: r =>
          r.group_code ? escapeHtml(r.group_code) : '<span style="color:#d32f2f;">— не призначено</span>' },
        { key: 'attendance', label: 'Контроль 10 днів', render: r => renderAttendanceBadge(r) },
        { key: 'period', label: 'Початок / Завершення', render: r =>
          `${escapeHtml(formatDateUA(r.study_start_date))} — ${escapeHtml(formatDateUA(r.planned_end_date))}` },
        { key: 'plan', label: 'Освітня програма та форма', render: r =>
          `${escapeHtml(spMap.get(r.study_plan_id) || '—')}, ${escapeHtml(r.study_form || '—')}` },
        { key: 'funding', label: 'Фінансування та кат.', render: r =>
          `${escapeHtml(r.funding_source || '—')}, Кат. ${escapeHtml(r.category_code || '—')}` }
      ],
      rows: filtered,
      hideInactive,
      onToggleInactive: v => { hideInactive = v; draw(); },
      actions: [
        { label: 'Картка слухача (перегляд та історія навчання)', min: 1, max: 1, onClick: ([r]) => openStudentCardModal(r) },
        { label: 'Встановити навчальну групу', min: 1, onClick: sel => openAssignGroupModal(sel) },
        { label: 'Підтвердити початок навчання (зняти контроль 10 днів)', min: 1, onClick: sel => openConfirmAttendanceModal(sel) },
        { label: 'Змінити дату закінчення навчання', min: 1, onClick: sel => openChangeEndDateModal(sel) },
        { label: 'Додати статус «Відрахування»', min: 1, onClick: sel => openExpulsionModal(sel) },
        { label: 'Скасувати запис про зарахування (КЕП)', min: 1, max: 1, onClick: ([r]) => {
          const active = ensureActiveStudents([r]);
          if (!active) return;
          openCancelEnrollmentModal(r, pMap.get(r.person_id), CANCEL_REASONS[0], async () => {
            await loadData();
            draw();
          });
        }},
        { label: 'Додати статус «Закінчення навчання»', min: 1, onClick: sel => openGraduationModal(sel) }
      ]
    });

    workspace.replaceChildren(titleEl, stepper, searchBar, table);
    bindPersonLinks(workspace, { onRefresh: async () => { await loadData(); draw(); } });

    workspace.querySelectorAll('.btn-open-stu').forEach(btn => {
      btn.addEventListener('click', e => {
        e.preventDefault();
        const st = students.find(x => String(x.id) === btn.dataset.stuId);
        if (st) openStudentCardModal(st);
      });
    });

    const input = searchBar.querySelector('#stu-search');
    input.addEventListener('input', e => {
      searchQuery = e.target.value;
      const pos = input.selectionStart;
      draw();
      const next = workspace.querySelector('#stu-search');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    });
    searchBar.querySelector('#stu-group-filter').addEventListener('change', e => {
      groupFilter = e.target.value;
      draw();
    });
    searchBar.querySelector('#btn-stu-clear').addEventListener('click', () => {
      searchQuery = '';
      groupFilter = 'ALL';
      draw();
    });
  }

  await loadData();
  draw();
}

/**
 * Підмодуль 2. «Формування навчальних груп (потоків)» (#study-groups)
 * Повноцінний двопанельний робочий стіл методиста деканату ПВ.
 */
export async function renderStudyGroupsModule(workspace) {
  const pageTitle = 'Формування навчальних груп (потоків)';
  let groups = [];
  let students = [];
  let persons = [];
  let apps = [];
  let studyPlans = [];
  let curators = [];

  let formFilter = 'ALL';
  let durationFilter = 'ALL';
  let waveFilter = 'ALL';
  let searchQuery = '';
  const selectedStudentIds = new Set();
  const collapsedClusters = new Set();
  const expandedGroups = new Set();

  async function loadData() {
    const [gData, sRes, pRes, aRes, spRes, cData] = await Promise.all([
      safeFetchTable('study_groups', 'group_code', true),
      supabase.from('students_pv').select('*').order('id', { ascending: true }),
      supabase.from('physical_persons').select('*').order('last_name'),
      supabase.from('applications').select('*'),
      supabase.from('study_plans').select('*').order('plan_name'),
      safeFetchTable('curator_assignments', 'id', false)
    ]);
    groups = gData;
    students = sRes.data || [];
    persons = pRes.data || [];
    apps = aRes.data || [];
    studyPlans = spRes.data || [];
    curators = cData;
  }

  function getGroupStudents(groupCode) {
    return students.filter(s => s.status === 'Навчається' && s.group_code === groupCode);
  }

  function getGroupCurator(groupCode) {
    return curators.find(c => c.group_code === groupCode) || null;
  }

  function getStudentDuration(stu, spMap) {
    if (stu.duration_months) return Number(stu.duration_months);
    const sp = spMap.get(Number(stu.study_plan_id));
    return Number(sp?.duration_months || 6);
  }

  function getGroupSubjectLabel(g) {
    if (g.is_interdisciplinary_stream) {
      return g.elective_subject || 'Міжпредметний потік (підгрупи)';
    }
    if (g.elective_subject === 'Іноземна мова' && g.elective_lang_detail) {
      return `${g.elective_subject} (${g.elective_lang_detail})`;
    }
    return g.elective_subject || '—';
  }

  function openGroupFormModal(row = null) {
    const spOpts = studyPlans.map(sp =>
      `<option value="${escapeHtml(sp.id)}" ${Number(row?.study_plan_id) === Number(sp.id) ? 'selected' : ''}>${escapeHtml(sp.plan_name)}</option>`
    ).join('');
    const subjOpts = FOURTH_SUBJECTS.map(s =>
      `<option value="${s}" ${row?.elective_subject === s ? 'selected' : ''}>${s}</option>`
    ).join('');
    const langOpts = FOREIGN_LANGUAGES.map(l =>
      `<option value="${l}" ${row?.elective_lang_detail === l ? 'selected' : ''}>${l}</option>`
    ).join('');

    const modal = openModal({
      title: row ? `Редагувати навчальну групу (ID: ${row.id})` : 'Створити навчальну групу',
      primaryBtnText: 'ЗБЕРЕГТИ',
      wide: true,
      bodyHtml: `
        <div class="form-grid">
          <label class="field">Шифр групи *<input name="group_code" value="${escapeHtml(row?.group_code || '')}" placeholder="ПВ-01"></label>
          <label class="field">Назва потоку / групи *<input name="group_name" value="${escapeHtml(row?.group_name || '')}" placeholder="Денний потік (Англійська мова)"></label>
          <label class="field">Форма підготовки *
            <select name="study_form">
              <option value="Денна" ${row?.study_form === 'Денна' ? 'selected' : ''}>Денна</option>
              <option value="Дистанційна" ${row?.study_form === 'Дистанційна' ? 'selected' : ''}>Дистанційна</option>
            </select>
          </label>
          <label class="field">Освітня програма
            <select name="study_plan_id">${spOpts}</select>
          </label>
          <label class="field">4-й предмет на вибір *
            <select name="elective_subject">${subjOpts}</select>
          </label>
          <label class="field" id="grp-lang-wrap" style="display:${row?.elective_subject === 'Іноземна мова' ? 'block' : 'none'};">Деталізація іноземної мови
            <select name="elective_lang_detail">${langOpts}</select>
          </label>
          <label class="field">Максимальна наповнюваність (ліміт місць)<input type="number" name="max_students" value="${escapeHtml(row?.max_students || 25)}" min="1"></label>
        </div>
        <label class="checkbox-inline" style="margin-top:6px;">
          <input type="checkbox" name="is_interdisciplinary_stream" ${row?.is_interdisciplinary_stream ? 'checked' : ''}>
          Міжпредметний потік (дозволити об'єднання різних 4-х предметів)
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const val = name => m.querySelector(`[name="${name}"]`)?.value.trim() || '';
        const group_code = val('group_code');
        const group_name = val('group_name');
        const is_interdisciplinary_stream = m.querySelector('[name="is_interdisciplinary_stream"]').checked;
        const elective_subject = is_interdisciplinary_stream ? 'Міжпредметний потік (підгрупи)' : val('elective_subject');
        if (!group_code || !group_name) {
          m.querySelector('.error').textContent = 'Вкажіть шифр та назву навчальної групи.';
          return false;
        }
        const payload = {
          group_code,
          group_name,
          study_form: val('study_form'),
          study_plan_id: Number(val('study_plan_id')) || null,
          elective_subject,
          elective_lang_detail: (!is_interdisciplinary_stream && elective_subject === 'Іноземна мова') ? val('elective_lang_detail') : null,
          max_students: Number(val('max_students')) || 25,
          is_interdisciplinary_stream
        };
        if (row) {
          await updateRow('study_groups', row.id, payload);
          await logAudit('study_groups', 'UPDATE_GROUP', row.id, `Оновлено групу ${group_code}`);
        } else {
          const created = await insertRow('study_groups', payload);
          await logAudit('study_groups', 'CREATE_GROUP', created.id, `Створено групу ${group_code}`);
        }
        await loadData();
        draw();
      }
    });

    const subjSel = modal.querySelector('[name="elective_subject"]');
    const langWrap = modal.querySelector('#grp-lang-wrap');
    subjSel.addEventListener('change', () => {
      langWrap.style.display = subjSel.value === 'Іноземна мова' ? 'block' : 'none';
    });
  }

  async function assignSelectedToGroup(group) {
    const appMap = new Map(apps.map(a => [Number(a.id), a]));
    const selectedList = students.filter(s => selectedStudentIds.has(Number(s.id)));
    if (selectedList.length === 0) return;

    const wrongForm = selectedList.filter(s => s.study_form !== group.study_form);
    if (wrongForm.length > 0) {
      alert(
        `БЛОКУВАННЯ ПЕРЕМІЩЕННЯ!\n\n` +
        `Категорично заборонено об'єднувати в одну академічну групу слухачів Денної та Дистанційної форм.\n` +
        `Група «${group.group_code}» має форму «${group.study_form}», але серед виділених слухачів (${wrongForm.length} осіб) інша форма підготовки.`
      );
      return;
    }

    const doCommit = async (convertToStream = false) => {
      for (const s of selectedList) {
        await updateRow('students_pv', s.id, { group_code: group.group_code });
        selectedStudentIds.delete(Number(s.id));
        await logAudit('study_groups', 'ENROLL_TO_GROUP', s.id, `Слухача ID ${s.id} зараховано у групу ${group.group_code}`);
      }
      if (convertToStream && !group.is_interdisciplinary_stream) {
        await updateRow('study_groups', group.id, {
          is_interdisciplinary_stream: true,
          elective_subject: 'Міжпредметний потік (підгрупи)',
          elective_lang_detail: null
        });
        await logAudit('study_groups', 'CONVERT_TO_STREAM', group.id, `Групу ${group.group_code} переведено у міжпредметний потік`);
      }
      expandedGroups.add(group.group_code);
      await loadData();
      draw();
    };

    const groupSubjLabel = getGroupSubjectLabel(group);
    const wrongSubj = group.is_interdisciplinary_stream
      ? []
      : selectedList.filter(s => formatSubject(appMap.get(Number(s.application_id))) !== groupSubjLabel);

    const currentCount = getGroupStudents(group.group_code).length;
    const maxLimit = Number(group.max_students) || 25;
    const willExceed = (currentCount + selectedList.length) > maxLimit;

    if (wrongSubj.length > 0 || willExceed) {
      const warnings = [];
      if (wrongSubj.length > 0) {
        warnings.push(
          `У <b>${wrongSubj.length}</b> обраних слухачів профільний 4-й предмет відрізняється від предмета групи <b>«${escapeHtml(groupSubjLabel)}»</b>.`
        );
      }
      if (willExceed) {
        warnings.push(
          `Після додавання чисельність групи становитиме <b>${currentCount + selectedList.length} / ${maxLimit}</b> слухачів (перевищення ліміту місць!).`
        );
      }

      openModal({
        title: `Попередження при комплектуванні групи ${group.group_code}`,
        primaryBtnText: 'ПІДТВЕРДИТИ ВКЛЮЧЕННЯ',
        bodyHtml: `
          <div class="ed-notice-warn">${warnings.join('<br>')}</div>
          ${wrongSubj.length > 0 ? `
            <label class="checkbox-inline" style="margin-top:8px;">
              <input type="checkbox" name="convert_stream" checked>
              Перевести групу «${escapeHtml(group.group_code)}» у статус <b>міжпредметного потоку</b>
            </label>
          ` : ''}
          <p style="margin-top:6px;">Все одно включити <b>${selectedList.length}</b> обраних слухачів до групи?</p>
        `,
        async onPrimaryClick(m) {
          const convert = Boolean(m.querySelector('[name="convert_stream"]')?.checked);
          await doCommit(convert);
        }
      });
      return;
    }

    await doCommit(false);
  }

  function openAutoGroupModal() {
    const appMap = new Map(apps.map(a => [Number(a.id), a]));

    const modal = openModal({
      title: 'Автоматичне комплектування навчальних груп',
      primaryBtnText: 'СФОРМУВАТИ ПРОТОКОЛ',
      wide: true,
      bodyHtml: `
        <div class="card-section">
          <div class="card-section-title">1. Параметри авторозподілу</div>
          <div class="card-section-body">
            <div class="form-grid-3">
              <label class="field">Форма підготовки
                <select name="auto_form">
                  <option value="Денна">Денна</option>
                  <option value="Дистанційна">Дистанційна</option>
                </select>
              </label>
              <label class="field">Хвиля зарахування
                <select name="auto_wave">
                  <option value="ALL">Усі хвилі</option>
                  <option value="До 1 грудня">До 1 грудня</option>
                  <option value="До 1 березня">До 1 березня</option>
                </select>
              </label>
              <label class="field">Префікс шифру груп *
                <input name="prefix" value="ПВ-Д" placeholder="ПВ-Д / ПВ-ДН">
              </label>
              <label class="field">Мінімальна чисельність
                <input type="number" name="min_size" value="12" min="1">
              </label>
              <label class="field">Максимальна чисельність
                <input type="number" name="max_size" value="25" min="2">
              </label>
            </div>
            <label class="checkbox-inline" style="margin-top:6px;">
              <input type="checkbox" name="merge_small" checked>
              Об'єднувати нечисленні предмети (&lt; мін. чисельності) у спільний міжпредметний потік
            </label>
            <div style="margin-top:8px;">
              <button type="button" class="btn small secondary" id="btn-run-preview">⚡ РОЗРАХУВАТИ ПОПЕРЕДНІЙ ПРОТОКОЛ</button>
            </div>
          </div>
        </div>
        <div id="auto-preview-area">
          <div class="info-note">Налаштуйте параметри та натисніть <b>«РОЗРАХУВАТИ ПОПЕРЕДНІЙ ПРОТОКОЛ»</b> для перегляду запропонованих груп перед записом у БД.</div>
        </div>
        <p class="error" id="auto-err"></p>
      `,
      async onPrimaryClick() {
        if (!proposedGroups || proposedGroups.length === 0) {
          modal.querySelector('#auto-err').textContent = 'Спершу розрахуйте попередній протокол розподілу.';
          return false;
        }
        for (const pg of proposedGroups) {
          await insertRow('study_groups', {
            group_code: pg.group_code,
            group_name: pg.group_name,
            study_form: pg.study_form,
            study_plan_id: pg.study_plan_id,
            elective_subject: pg.elective_subject,
            elective_lang_detail: pg.elective_lang_detail,
            max_students: pg.max_students,
            is_interdisciplinary_stream: pg.is_interdisciplinary_stream
          });
          for (const stu of pg.students) {
            await updateRow('students_pv', stu.id, { group_code: pg.group_code });
            selectedStudentIds.delete(Number(stu.id));
          }
          await logAudit('study_groups', 'AUTO_CREATE_GROUP', pg.group_code, `Автокомплектування: створено групу ${pg.group_code} (${pg.students.length} осіб)`);
        }
        alert(`Успішно створено ${proposedGroups.length} навчальних груп та розподілено слухачів.`);
        await loadData();
        draw();
      }
    });

    let proposedGroups = null;
    const formSel = modal.querySelector('[name="auto_form"]');
    const prefixInp = modal.querySelector('[name="prefix"]');
    formSel.addEventListener('change', () => {
      prefixInp.value = formSel.value === 'Дистанційна' ? 'ПВ-ДН' : 'ПВ-Д';
    });

    const pMap = new Map(persons.map(p => [Number(p.id), p]));

    modal.querySelector('#btn-run-preview').addEventListener('click', () => {
      const study_form = formSel.value;
      const wave = modal.querySelector('[name="auto_wave"]').value;
      const prefix = prefixInp.value.trim() || (study_form === 'Дистанційна' ? 'ПВ-ДН' : 'ПВ-Д');
      const minSize = Math.max(1, Number(modal.querySelector('[name="min_size"]').value) || 12);
      const maxSize = Math.max(minSize, Number(modal.querySelector('[name="max_size"]').value) || 25);
      const mergeSmall = modal.querySelector('[name="merge_small"]').checked;
      const errEl = modal.querySelector('#auto-err');
      const previewArea = modal.querySelector('#auto-preview-area');
      const primaryBtn = modal.querySelector('.primary');

      errEl.textContent = '';

      const pool = students.filter(s => {
        if (s.status !== 'Навчається' || s.group_code) return false;
        if (s.study_form !== study_form) return false;
        if (wave !== 'ALL') {
          const app = appMap.get(Number(s.application_id));
          if (!app || app.enrollment_wave !== wave) return false;
        }
        return true;
      });

      if (pool.length === 0) {
        proposedGroups = null;
        previewArea.innerHTML = '<div class="ed-notice-warn">Немає нерозподілених слухачів за заданими фільтрами.</div>';
        return;
      }

      const clusters = new Map();
      for (const s of pool) {
        const app = appMap.get(Number(s.application_id));
        const subj = formatSubject(app);
        if (!clusters.has(subj)) clusters.set(subj, []);
        clusters.get(subj).push({ stu: s, app });
      }

      const existingCodes = new Set(groups.map(g => g.group_code));
      let seq = 1;
      const nextCode = () => {
        let code;
        do {
          code = `${prefix}-${String(seq++).padStart(2, '0')}`;
        } while (existingCodes.has(code));
        existingCodes.add(code);
        return code;
      };

      const result = [];
      const smallRemainder = [];

      for (const [subj, items] of clusters.entries()) {
        if (items.length >= minSize) {
          const groupCount = Math.ceil(items.length / maxSize);
          const baseSize = Math.floor(items.length / groupCount);
          const extra = items.length % groupCount;
          let offset = 0;
          for (let i = 0; i < groupCount; i++) {
            const size = baseSize + (i < extra ? 1 : 0);
            const slice = items.slice(offset, offset + size);
            offset += size;
            const code = nextCode();
            const firstApp = slice[0].app || {};
            result.push({
              group_code: code,
              group_name: `${study_form} група (${subj})`,
              study_form,
              study_plan_id: slice[0].stu.study_plan_id || null,
              elective_subject: firstApp.elective_subject || subj,
              elective_lang_detail: firstApp.elective_lang_detail || null,
              max_students: maxSize,
              is_interdisciplinary_stream: false,
              display_subject: subj,
              students: slice.map(x => x.stu)
            });
          }
        } else if (mergeSmall) {
          smallRemainder.push(...items);
        } else {
          const code = nextCode();
          const firstApp = items[0].app || {};
          result.push({
            group_code: code,
            group_name: `${study_form} група (${subj})`,
            study_form,
            study_plan_id: items[0].stu.study_plan_id || null,
            elective_subject: firstApp.elective_subject || subj,
            elective_lang_detail: firstApp.elective_lang_detail || null,
            max_students: maxSize,
            is_interdisciplinary_stream: false,
            display_subject: subj,
            students: items.map(x => x.stu)
          });
        }
      }

      if (smallRemainder.length > 0) {
        const streamCount = Math.ceil(smallRemainder.length / maxSize);
        const baseSize = Math.floor(smallRemainder.length / streamCount);
        const extra = smallRemainder.length % streamCount;
        let offset = 0;
        for (let i = 0; i < streamCount; i++) {
          const size = baseSize + (i < extra ? 1 : 0);
          const slice = smallRemainder.slice(offset, offset + size);
          offset += size;
          const code = nextCode();
          result.push({
            group_code: code,
            group_name: `${study_form} міжпредметний потік`,
            study_form,
            study_plan_id: slice[0].stu.study_plan_id || null,
            elective_subject: 'Міжпредметний потік (підгрупи)',
            elective_lang_detail: null,
            max_students: maxSize,
            is_interdisciplinary_stream: true,
            display_subject: 'Міжпредметний потік (підгрупи)',
            students: slice.map(x => x.stu)
          });
        }
      }

      proposedGroups = result;
      primaryBtn.textContent = 'ЗАТВЕРДИТИ ТА ЗАПИСАТИ В БД';

      const rowsHtml = result.map(pg => `
        <tr>
          <td><b>${escapeHtml(pg.group_code)}</b></td>
          <td>${escapeHtml(pg.study_form)}</td>
          <td>${escapeHtml(pg.display_subject)}${pg.is_interdisciplinary_stream ? ' <span class="badge-pending">[Потік]</span>' : ''}</td>
          <td style="text-align:center;"><b>${pg.students.length}</b> / ${pg.max_students}</td>
          <td style="white-space:normal;">${pg.students.map(st => escapeHtml(personName(pMap.get(Number(st.person_id))))).join(', ')}</td>
        </tr>`).join('');

      previewArea.innerHTML = `
        <div class="card-section">
          <div class="card-section-title">2. Попередній протокол розподілу (груп: ${result.length}, слухачів: ${pool.length})</div>
          <div class="card-section-body">
            <table class="kv-table">
              <thead><tr><th>Шифр</th><th>Форма</th><th>Предмет / Потік</th><th>К-сть</th><th>Поіменний перелік</th></tr></thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>`;
    });
  }

  function openMergeGroupsModal() {
    if (groups.length < 2) {
      alert('Для об’єднання необхідно мати щонайменше 2 сформовані навчальні групи.');
      return;
    }

    const opts = groups.map(g => {
      const cnt = getGroupStudents(g.group_code).length;
      return `<option value="${escapeHtml(g.id)}">${escapeHtml(g.group_code)} — ${escapeHtml(g.study_form)} (${cnt} осіб)</option>`;
    }).join('');

    openModal({
      title: 'Реорганізація: об’єднати дві групи в одну',
      primaryBtnText: 'ОБ’ЄДНАТИ ГРУПИ',
      bodyHtml: `
        <div class="info-note">Усі слухачі з <b>групи-джерела</b> будуть перенесені в <b>цільову групу</b> (однієї форми підготовки), після чого порожня група-джерело буде видалена.</div>
        <label class="field">Група-джерело (буде розформована) *
          <select name="source_id">${opts}</select>
        </label>
        <label class="field">Цільова група (залишається) *
          <select name="target_id">${opts}</select>
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const srcId = Number(m.querySelector('[name="source_id"]').value);
        const tgtId = Number(m.querySelector('[name="target_id"]').value);
        const errEl = m.querySelector('.error');

        if (srcId === tgtId) {
          errEl.textContent = 'Група-джерело та цільова група не можуть збігатися.';
          return false;
        }
        const src = groups.find(g => Number(g.id) === srcId);
        const tgt = groups.find(g => Number(g.id) === tgtId);
        if (!src || !tgt) return false;

        if (src.study_form !== tgt.study_form) {
          errEl.textContent = `Неможливо об’єднати групи різних форм підготовки (${src.study_form} та ${tgt.study_form}).`;
          return false;
        }

        const srcStudents = getGroupStudents(src.group_code);
        for (const s of srcStudents) {
          await updateRow('students_pv', s.id, { group_code: tgt.group_code });
        }
        await deleteRow('study_groups', src.id);
        await logAudit('study_groups', 'MERGE_GROUPS', tgt.id, `Об'єднано групу ${src.group_code} (${srcStudents.length} осіб) у ${tgt.group_code}`);
        expandedGroups.add(tgt.group_code);
        await loadData();
        draw();
      }
    });
  }

  function printGroupRoster(group) {
    const pMap = new Map(persons.map(p => [Number(p.id), p]));
    const appMap = new Map(apps.map(a => [Number(a.id), a]));
    const curator = getGroupCurator(group.group_code);
    const list = getGroupStudents(group.group_code);

    const rowsHtml = list.map((s, idx) => {
      const p = pMap.get(Number(s.person_id)) || {};
      const app = appMap.get(Number(s.application_id)) || {};
      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td>${escapeHtml(personName(p))}</td>
          <td style="text-align:center;">${escapeHtml(s.id)}</td>
          <td style="text-align:center;">${escapeHtml(s.category_code || '—')}</td>
          <td>${escapeHtml(formatSubject(app))}</td>
          <td>${escapeHtml(s.funding_source || '—')}</td>
          <td style="text-align:center;">${app.needs_dormitory ? 'Так' : 'Ні'}</td>
        </tr>`;
    }).join('') || '<tr><td colspan="7" style="text-align:center;">У групі ще немає слухачів</td></tr>';

    const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Список групи ${escapeHtml(group.group_code)}</title>
  <style>
    @page { size: A4; margin: 15mm 15mm 15mm 20mm; }
    body { font-family: "Times New Roman", serif; font-size: 11pt; color: #000; margin: 0; padding: 0; background: #fff; }
    .page { width: 210mm; margin: 0 auto; padding: 15mm 15mm 15mm 20mm; box-sizing: border-box; }
    @media print { .page { width: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .header { text-align: center; font-weight: bold; margin-bottom: 14px; line-height: 1.3; }
    h2 { text-align: center; text-transform: uppercase; font-size: 13pt; margin: 10px 0; }
    .meta { margin-bottom: 12px; font-size: 11pt; line-height: 1.4; }
    table { width: 100%; border-collapse: collapse; font-size: 10pt; }
    th, td { border: 1px solid #000; padding: 4px 5px; }
    th { background: #f2f2f2; text-align: center; }
    .signs { margin-top: 28px; display: flex; justify-content: space-between; font-size: 11pt; }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>
      ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
      Підготовче відділення «Відкритий шлях до вищої освіти»
    </div>
    <h2>Поіменний список навчальної групи ${escapeHtml(group.group_code)}</h2>
    <div class="meta">
      <div><b>Назва потоку/групи:</b> ${escapeHtml(group.group_name || '—')}</div>
      <div><b>Форма підготовки:</b> ${escapeHtml(group.study_form || '—')} &nbsp;|&nbsp; <b>4-й предмет:</b> ${escapeHtml(getGroupSubjectLabel(group))}</div>
      <div><b>Закріплений куратор:</b> ${escapeHtml(curator?.curator_full_name || '— не призначено')} &nbsp;|&nbsp; <b>Кількість слухачів:</b> ${list.length}</div>
    </div>
    <table>
      <thead>
        <tr>
          <th style="width:6%;">№ з/п</th>
          <th style="width:28%;">ПІБ слухача</th>
          <th style="width:9%;">ID картки</th>
          <th style="width:8%;">Кат. (1–9)</th>
          <th style="width:19%;">4-й предмет</th>
          <th style="width:20%;">Джерело фінансування</th>
          <th style="width:10%;">Гуртожиток</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div class="signs">
      <div>Завідувач підготовчого відділення ______________ / ________________ /</div>
      <div>Старший куратор ______________ / Ісіков Я. А. /</div>
    </div>
  </div>
</body>
</html>`;

    openDocExportWindow(`Список групи ${group.group_code}`, html, `Список_групи_${group.group_code}`);
  }

  function printSummaryDistribution() {
    let totalAll = 0;
    let totalDay = 0;
    let totalRemote = 0;
    let totalBudget = 0;
    let totalContract = 0;
    let totalGrantCat = 0;

    const rowsHtml = groups.map((g, idx) => {
      const list = getGroupStudents(g.group_code);
      const cnt = list.length;
      const dayCnt = list.filter(s => s.study_form === 'Денна').length;
      const remCnt = list.filter(s => s.study_form === 'Дистанційна').length;
      const budCnt = list.filter(s => String(s.funding_source || '').includes('бюджет')).length;
      const conCnt = cnt - budCnt;
      const grantCnt = list.filter(s => {
        const c = Number(s.category_code);
        return c >= 1 && c <= 4;
      }).length;

      totalAll += cnt;
      totalDay += dayCnt;
      totalRemote += remCnt;
      totalBudget += budCnt;
      totalContract += conCnt;
      totalGrantCat += grantCnt;

      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td><b>${escapeHtml(g.group_code)}</b></td>
          <td>${escapeHtml(getGroupSubjectLabel(g))}</td>
          <td style="text-align:center;">${escapeHtml(g.study_form)}</td>
          <td style="text-align:center;"><b>${cnt}</b> / ${g.max_students || 25}</td>
          <td style="text-align:center;">${budCnt}</td>
          <td style="text-align:center;">${conCnt}</td>
          <td style="text-align:center;">${grantCnt}</td>
        </tr>`;
    }).join('') || '<tr><td colspan="8" style="text-align:center;">Навчальні групи ще не сформовані</td></tr>';

    const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Зведена відомість розподілу слухачів</title>
  <style>
    @page { size: A4; margin: 15mm; }
    body { font-family: "Times New Roman", serif; font-size: 11pt; color: #000; margin: 0; padding: 0; background: #fff; }
    .page { width: 210mm; margin: 0 auto; padding: 15mm; box-sizing: border-box; }
    @media print { .page { width: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .header { text-align: center; font-weight: bold; margin-bottom: 14px; }
    h2 { text-align: center; text-transform: uppercase; font-size: 13pt; margin: 10px 0; }
    table { width: 100%; border-collapse: collapse; font-size: 10pt; margin-top: 10px; }
    th, td { border: 1px solid #000; padding: 4px 6px; }
    th { background: #f2f2f2; text-align: center; }
    tfoot td { font-weight: bold; background: #fafafa; }
    .signs { margin-top: 28px; display: flex; justify-content: space-between; font-size: 11pt; }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>
      ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
      Підготовче відділення «Відкритий шлях до вищої освіти»
    </div>
    <h2>Зведена відомість розподілу слухачів по навчальних групах</h2>
    <div style="margin-bottom:10px;font-size:10.5pt;">
      <b>Дата формування:</b> ${escapeHtml(formatDateUA(new Date().toISOString()))} &nbsp;|&nbsp;
      <b>Всього груп:</b> ${groups.length} &nbsp;|&nbsp;
      <b>Не розподілено:</b> ${students.filter(s => s.status === 'Навчається' && !s.group_code).length} осіб
    </div>
    <table>
      <thead>
        <tr>
          <th>№</th>
          <th>Шифр групи</th>
          <th>4-й предмет / Потік</th>
          <th>Форма</th>
          <th>Зарах. / Ліміт</th>
          <th>Бюджет</th>
          <th>Контракт</th>
          <th>Кат. 1–4 (грант)</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
      <tfoot>
        <tr>
          <td colspan="4" style="text-align:right;">РАЗОМ ПО ПВ (денна: ${totalDay}, дистанційна: ${totalRemote}):</td>
          <td style="text-align:center;">${totalAll}</td>
          <td style="text-align:center;">${totalBudget}</td>
          <td style="text-align:center;">${totalContract}</td>
          <td style="text-align:center;">${totalGrantCat}</td>
        </tr>
      </tfoot>
    </table>
    <div class="signs">
      <div>Завідувач підготовчого відділення ______________ / ________________ /</div>
      <div>Старший куратор ______________ / Ісіков Я. А. /</div>
    </div>
  </div>
</body>
</html>`;

    openDocExportWindow('Зведена відомість розподілу слухачів', html, `Зведена_відомість_ПВ_${formatDateUA(new Date().toISOString())}`);
  }

  function draw() {
    const pMap = new Map(persons.map(p => [Number(p.id), p]));
    const spMap = new Map(studyPlans.map(sp => [Number(sp.id), sp]));
    const appMap = new Map(apps.map(a => [Number(a.id), a]));

    const allUnassigned = students.filter(s => s.status === 'Навчається' && !s.group_code);
    const dayUnassignedCount = allUnassigned.filter(s => s.study_form === 'Денна').length;
    const remUnassignedCount = allUnassigned.filter(s => s.study_form === 'Дистанційна').length;

    const q = searchQuery.trim().toLowerCase();

    const filteredUnassigned = allUnassigned.filter(s => {
      const app = appMap.get(Number(s.application_id)) || {};
      const dur = getStudentDuration(s, spMap);
      if (formFilter !== 'ALL' && s.study_form !== formFilter) return false;
      if (durationFilter !== 'ALL' && dur !== Number(durationFilter)) return false;
      if (waveFilter !== 'ALL' && app.enrollment_wave !== waveFilter) return false;
      if (q) {
        const p = pMap.get(Number(s.person_id));
        const hay = `${s.id} ${personName(p)} ${p?.rnokpp || ''} ${formatSubject(app)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const clusters = new Map();
    for (const s of filteredUnassigned) {
      const app = appMap.get(Number(s.application_id)) || {};
      const subj = formatSubject(app);
      if (!clusters.has(subj)) clusters.set(subj, []);
      clusters.get(subj).push({ stu: s, app, p: pMap.get(Number(s.person_id)) || {} });
    }
    const sortedClusterEntries = [...clusters.entries()].sort((a, b) => b[1].length - a[1].length);

    const filteredGroups = groups.filter(g => {
      if (formFilter !== 'ALL' && g.study_form !== formFilter) return false;
      if (q) {
        const hay = `${g.group_code} ${g.group_name || ''} ${getGroupSubjectLabel(g)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const selectedCount = selectedStudentIds.size;

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const toolbar = document.createElement('div');
    toolbar.className = 'sg-toolbar';
    toolbar.innerHTML = `
      <div class="sg-filters">
        <label>Форма:
          <select id="sg-form-filter">
            <option value="ALL" ${formFilter === 'ALL' ? 'selected' : ''}>Усі форми</option>
            <option value="Денна" ${formFilter === 'Денна' ? 'selected' : ''}>Денна</option>
            <option value="Дистанційна" ${formFilter === 'Дистанційна' ? 'selected' : ''}>Дистанційна</option>
          </select>
        </label>
        <label>Тривалість:
          <select id="sg-dur-filter">
            <option value="ALL" ${durationFilter === 'ALL' ? 'selected' : ''}>Усі</option>
            <option value="3" ${durationFilter === '3' ? 'selected' : ''}>3 міс.</option>
            <option value="6" ${durationFilter === '6' ? 'selected' : ''}>6 міс.</option>
          </select>
        </label>
        <label>Хвиля:
          <select id="sg-wave-filter">
            <option value="ALL" ${waveFilter === 'ALL' ? 'selected' : ''}>Усі хвилі</option>
            <option value="До 1 грудня" ${waveFilter === 'До 1 грудня' ? 'selected' : ''}>До 1 грудня</option>
            <option value="До 1 березня" ${waveFilter === 'До 1 березня' ? 'selected' : ''}>До 1 березня</option>
          </select>
        </label>
        <input type="text" id="sg-search" placeholder="Пошук за ПІБ або шифром групи..." value="${escapeHtml(searchQuery)}">
        <span class="sg-counter">
          Не розподілено по групах: <b>${allUnassigned.length} осіб</b> (денна: ${dayUnassignedCount} / дистанційна: ${remUnassignedCount})
        </span>
      </div>
      <div class="sg-actions">
        <button type="button" class="btn small" id="btn-sg-create">+ СТВОРИТИ НАВЧАЛЬНУ ГРУПУ</button>
        <button type="button" class="btn small secondary" id="btn-sg-auto">⚡ АВТОМАТИЧНЕ КОМПЛЕКТУВАННЯ НАВЧАЛЬНИХ ГРУП</button>
        <button type="button" class="btn small secondary" id="btn-sg-merge">🔄 РЕОРГАНІЗАЦІЯ (ОБ'ЄДНАТИ ГРУПИ)</button>
        <button type="button" class="btn small secondary" id="btn-sg-summary">🖨 ЗВЕДЕНА ВІДОМІСТЬ РОЗПОДІЛУ (А4)</button>
      </div>
    `;

    const split = document.createElement('div');
    split.className = 'sg-split';

    const leftHtml = sortedClusterEntries.map(([subj, items]) => {
      const isCollapsed = collapsedClusters.has(subj);
      const allInClusterSelected = items.length > 0 && items.every(x => selectedStudentIds.has(Number(x.stu.id)));
      const rowsHtml = items.map(({ stu, app, p }) => {
        const checked = selectedStudentIds.has(Number(stu.id));
        return `
          <div class="sg-stu-row ${checked ? 'selected' : ''}" data-stu-id="${escapeHtml(stu.id)}">
            <input type="checkbox" class="sg-stu-chk" data-stu-id="${escapeHtml(stu.id)}" ${checked ? 'checked' : ''}>
            <div class="sg-stu-info">
              <div class="sg-stu-name">
                <button type="button" class="person-link" data-person-id="${escapeHtml(stu.person_id)}">${escapeHtml(personName(p))}</button>
                <span class="sg-stu-id">#${escapeHtml(stu.id)}</span>
              </div>
              <div class="sg-stu-badges">
                <span class="sg-tag">${escapeHtml(stu.study_form || '—')}</span>
                <span class="sg-tag">Кат. ${escapeHtml(stu.category_code || '—')}</span>
                ${app.needs_dormitory ? '<span class="sg-tag dorm">🏠 Гуртожиток</span>' : ''}
                <span class="sg-tag">${renderAttendanceBadge(stu)}</span>
              </div>
            </div>
          </div>`;
      }).join('');

      return `
        <div class="sg-cluster ${isCollapsed ? 'collapsed' : ''}" data-cluster="${escapeHtml(subj)}">
          <div class="sg-cluster-head">
            <input type="checkbox" class="sg-cluster-chk" data-cluster="${escapeHtml(subj)}" ${allInClusterSelected ? 'checked' : ''} title="Вибрати всіх у кластері">
            <button type="button" class="sg-cluster-toggle" data-cluster="${escapeHtml(subj)}">
              <span>${isCollapsed ? '►' : '▼'}</span>
              <b>${escapeHtml(subj)}</b> — ${items.length} осіб
            </button>
          </div>
          <div class="sg-cluster-body" ${isCollapsed ? 'hidden' : ''}>${rowsHtml}</div>
        </div>`;
    }).join('') || '<div class="info-note" style="margin:8px;">За обраними фільтрами нерозподілених слухачів немає.</div>';

    const rightHtml = filteredGroups.map(g => {
      const gStudents = getGroupStudents(g.group_code);
      const cnt = gStudents.length;
      const maxLim = Number(g.max_students) || 25;
      const capClass = cnt > maxLim ? 'badge-invalid' : cnt < 12 ? 'badge-pending' : 'badge-valid';
      const curator = getGroupCurator(g.group_code);
      const sp = spMap.get(Number(g.study_plan_id));
      const isExpanded = expandedGroups.has(g.group_code);

      const gRowsHtml = gStudents.map((s, idx) => {
        const p = pMap.get(Number(s.person_id)) || {};
        const app = appMap.get(Number(s.application_id)) || {};
        return `
          <tr>
            <td style="width:32px;text-align:center;">${idx + 1}</td>
            <td><button type="button" class="person-link" data-person-id="${escapeHtml(s.person_id)}">${escapeHtml(personName(p))}</button></td>
            <td style="width:52px;text-align:center;">Кат. ${escapeHtml(s.category_code || '—')}</td>
            <td>${escapeHtml(formatSubject(app))}</td>
            <td style="width:82px;text-align:right;">
              <button type="button" class="btn small secondary btn-sg-return" data-stu-id="${escapeHtml(s.id)}">↩ В резерв</button>
            </td>
          </tr>`;
      }).join('') || '<tr><td colspan="5" style="text-align:center;color:#757575;">Група порожня</td></tr>';

      return `
        <div class="sg-group-card">
          <div class="sg-group-head">
            <div class="sg-group-title">
              <b>${escapeHtml(g.group_code)}</b> — ${escapeHtml(g.group_name || '')}
              ${g.is_interdisciplinary_stream ? '<span class="sg-stream-badge">Міжпредметний потік</span>' : ''}
            </div>
            <div class="sg-group-meta">
              <span><b>Форма:</b> ${escapeHtml(g.study_form)}</span> |
              <span><b>Предмет:</b> ${escapeHtml(getGroupSubjectLabel(g))}</span> |
              <span><b>Програма:</b> ${escapeHtml(sp?.plan_name || '—')}</span>
            </div>
            <div class="sg-group-meta">
              <span><b>Зараховано:</b> <span class="${capClass}">${cnt} / ${maxLim} слухачів</span></span> |
              <span><b>Куратор:</b> ${escapeHtml(curator?.curator_full_name || '— куратора не призначено')}</span>
            </div>
          </div>
          <div class="sg-group-actions">
            <button type="button" class="btn small btn-sg-enroll" data-group-id="${escapeHtml(g.id)}" ${selectedCount === 0 ? 'disabled' : ''}>
              📥 ЗАРАХУВАТИ ОБРАНИХ (${selectedCount})
            </button>
            <button type="button" class="btn small secondary btn-sg-print" data-group-id="${escapeHtml(g.id)}">🖨 СПИСОК ГРУПИ</button>
            <button type="button" class="btn small secondary btn-sg-edit" data-group-id="${escapeHtml(g.id)}">✏️ РЕД.</button>
            <button type="button" class="btn small secondary btn-sg-disband" data-group-id="${escapeHtml(g.id)}">🗑 РОЗФОРМУВАТИ</button>
            <span class="spacer"></span>
            <button type="button" class="btn-actions btn-sg-toggle-roster" data-group-code="${escapeHtml(g.group_code)}">
              ${isExpanded ? '▲ Згорнути список' : `▼ Список (${cnt})`}
            </button>
          </div>
          <div class="sg-group-roster" ${isExpanded ? '' : 'hidden'}>
            <table>
              <thead><tr><th>№ з/п</th><th>ПІБ</th><th>Кат.</th><th>4-й предмет</th><th>Дія</th></tr></thead>
              <tbody>${gRowsHtml}</tbody>
            </table>
          </div>
        </div>`;
    }).join('') || '<div class="info-note" style="margin:8px;">Сформованих навчальних груп ще немає. Натисніть «+ СТВОРИТИ НАВЧАЛЬНУ ГРУПУ» або запустіть автокомплектування.</div>';

    split.innerHTML = `
      <div class="sg-panel sg-left">
        <div class="sg-panel-head">
          <span>Нерозподілений контингент (після СКЗ) — ${filteredUnassigned.length} осіб</span>
          ${selectedCount > 0 ? `<button type="button" class="btn-actions" id="btn-sg-clear-sel">Скинути (${selectedCount})</button>` : ''}
        </div>
        <div class="sg-panel-body">${leftHtml}</div>
      </div>
      <div class="sg-panel sg-right">
        <div class="sg-panel-head">
          <span>Реєстр сформованих навчальних груп (${filteredGroups.length})</span>
        </div>
        <div class="sg-panel-body">${rightHtml}</div>
      </div>
    `;

    workspace.replaceChildren(titleEl, toolbar, split);
    bindPersonLinks(workspace, { onRefresh: async () => { await loadData(); draw(); } });

    toolbar.querySelector('#sg-form-filter').addEventListener('change', e => { formFilter = e.target.value; draw(); });
    toolbar.querySelector('#sg-dur-filter').addEventListener('change', e => { durationFilter = e.target.value; draw(); });
    toolbar.querySelector('#sg-wave-filter').addEventListener('change', e => { waveFilter = e.target.value; draw(); });
    const searchInp = toolbar.querySelector('#sg-search');
    searchInp.addEventListener('input', e => {
      searchQuery = e.target.value;
      const pos = searchInp.selectionStart;
      draw();
      const next = workspace.querySelector('#sg-search');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    });

    toolbar.querySelector('#btn-sg-create').addEventListener('click', () => openGroupFormModal());
    toolbar.querySelector('#btn-sg-auto').addEventListener('click', () => openAutoGroupModal());
    toolbar.querySelector('#btn-sg-merge').addEventListener('click', () => openMergeGroupsModal());
    toolbar.querySelector('#btn-sg-summary').addEventListener('click', () => printSummaryDistribution());

    split.querySelector('#btn-sg-clear-sel')?.addEventListener('click', () => {
      selectedStudentIds.clear();
      draw();
    });

    split.querySelectorAll('.sg-cluster-toggle').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.cluster;
        if (collapsedClusters.has(key)) collapsedClusters.delete(key);
        else collapsedClusters.add(key);
        draw();
      });
    });

    split.querySelectorAll('.sg-cluster-chk').forEach(chk => {
      chk.addEventListener('change', () => {
        const key = chk.dataset.cluster;
        const items = clusters.get(key) || [];
        for (const item of items) {
          if (chk.checked) selectedStudentIds.add(Number(item.stu.id));
          else selectedStudentIds.delete(Number(item.stu.id));
        }
        draw();
      });
    });

    split.querySelectorAll('.sg-stu-chk').forEach(chk => {
      chk.addEventListener('change', () => {
        const id = Number(chk.dataset.stuId);
        if (chk.checked) selectedStudentIds.add(id);
        else selectedStudentIds.delete(id);
        draw();
      });
    });

    split.querySelectorAll('.btn-sg-enroll').forEach(btn => {
      btn.addEventListener('click', () => {
        const g = groups.find(x => String(x.id) === btn.dataset.groupId);
        if (g) assignSelectedToGroup(g);
      });
    });

    split.querySelectorAll('.btn-sg-print').forEach(btn => {
      btn.addEventListener('click', () => {
        const g = groups.find(x => String(x.id) === btn.dataset.groupId);
        if (g) printGroupRoster(g);
      });
    });

    split.querySelectorAll('.btn-sg-edit').forEach(btn => {
      btn.addEventListener('click', () => {
        const g = groups.find(x => String(x.id) === btn.dataset.groupId);
        if (g) openGroupFormModal(g);
      });
    });

    split.querySelectorAll('.btn-sg-disband').forEach(btn => {
      btn.addEventListener('click', () => {
        const g = groups.find(x => String(x.id) === btn.dataset.groupId);
        if (!g) return;
        const gStudents = getGroupStudents(g.group_code);
        openModal({
          title: `Розформувати групу ${g.group_code}`,
          primaryBtnText: 'РОЗФОРМУВАТИ',
          bodyHtml: `<div class="warn-note">Усіх слухачів групи (<b>${gStudents.length} осіб</b>) буде повернуто у нерозподілений резерв (<code>group_code = NULL</code>), а саму групу видалено.</div>`,
          async onPrimaryClick() {
            for (const s of gStudents) {
              await updateRow('students_pv', s.id, { group_code: null });
            }
            await deleteRow('study_groups', g.id);
            await logAudit('study_groups', 'DISBAND_GROUP', g.id, `Розформовано групу ${g.group_code}, повернуто в резерв: ${gStudents.length} осіб`);
            await loadData();
            draw();
          }
        });
      });
    });

    split.querySelectorAll('.btn-sg-toggle-roster').forEach(btn => {
      btn.addEventListener('click', () => {
        const code = btn.dataset.groupCode;
        if (expandedGroups.has(code)) expandedGroups.delete(code);
        else expandedGroups.add(code);
        draw();
      });
    });

    split.querySelectorAll('.btn-sg-return').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.stuId);
        await updateRow('students_pv', id, { group_code: null });
        await logAudit('study_groups', 'RETURN_TO_RESERVE', id, `Слухача ID ${id} повернуто в нерозподілений резерв`);
        await loadData();
        draw();
      });
    });
  }

  await loadData();
  draw();
}

/**
 * Підмодуль 3. «Контроль 10-денного строку початку навчання» (#attendance-control)
 * відповідно до пункту 19 Порядку реалізації експериментального проєкту (Постанова КМУ № 1628).
 */
export async function renderAttendanceControlModule(workspace) {
  const pageTitle = 'Контроль 10-денного строку початку навчання';
  let students = [];
  let persons = [];
  let grants = [];
  let apps = [];
  let activeStep = 0;

  async function loadData() {
    const [sRes, pRes, gData, aRes] = await Promise.all([
      supabase.from('students_pv').select('*').order('study_start_date', { ascending: true }),
      supabase.from('physical_persons').select('*'),
      safeFetchTable('grants_finances', 'id', false),
      supabase.from('applications').select('id, order_number, order_date')
    ]);
    if (sRes.error) throw sRes.error;
    students = sRes.data || [];
    persons = pRes.data || [];
    grants = gData;
    apps = aRes.data || [];
  }

  function printCancelOrderDraft({ orderNumber, orderDate, reason, targetStudents, pMap, appMap }) {
    const rowsHtml = targetStudents.map((s, idx) => {
      const p = pMap.get(Number(s.person_id)) || {};
      const app = appMap.get(Number(s.application_id)) || {};
      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td>${escapeHtml(personName(p))}</td>
          <td style="text-align:center;">${escapeHtml(s.id)}</td>
          <td style="text-align:center;">${escapeHtml(s.group_code || '— не призначено')}</td>
          <td style="text-align:center;">${escapeHtml(s.study_form || '—')}</td>
          <td style="text-align:center;">${escapeHtml(app.order_number ? `№ ${app.order_number} від ${formatDateUA(app.order_date)}` : '—')}</td>
          <td style="text-align:center;">${escapeHtml(formatDateUA(s.study_start_date))}</td>
        </tr>`;
    }).join('');

    const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Проєкт наказу № ${escapeHtml(orderNumber)} про скасування зарахування</title>
  <style>
    @page { size: A4; margin: 18mm 15mm 18mm 22mm; }
    body { font-family: "Times New Roman", serif; font-size: 12pt; color: #000; margin: 0; padding: 0; background: #fff; line-height: 1.4; }
    .page { width: 210mm; margin: 0 auto; padding: 18mm 15mm 18mm 22mm; box-sizing: border-box; }
    @media print { .page { width: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .header { text-align: center; font-weight: bold; margin-bottom: 18px; line-height: 1.3; }
    .doc-type { text-align: center; font-size: 14pt; font-weight: bold; letter-spacing: 1px; margin: 14px 0 6px; }
    .meta { display: flex; justify-content: space-between; margin: 12px 0 18px; font-weight: bold; }
    .subj { font-weight: bold; margin-bottom: 10px; }
    p { text-align: justify; text-indent: 12mm; margin: 6px 0; }
    table { width: 100%; border-collapse: collapse; margin: 12px 0 18px; font-size: 10pt; }
    th, td { border: 1px solid #000; padding: 4px 5px; }
    th { background: #f2f2f2; text-align: center; }
    .signs { margin-top: 32px; display: flex; justify-content: space-between; align-items: flex-end; }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>
      ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
      (Підготовче відділення «Відкритий шлях до вищої освіти»)
    </div>
    <div class="doc-type">ПРОЄКТ НАКАЗУ</div>
    <div class="meta">
      <span>м. Київ</span>
      <span>від ${escapeHtml(formatDateUA(orderDate))}</span>
      <span>№ ${escapeHtml(orderNumber)}</span>
    </div>
    <div class="subj">Про скасування наказу в частині зарахування слухачів підготовчого відділення</div>
    <p>Відповідно до <b>п. 19 Порядку</b> реалізації експериментального проєкту підготовки слухачів підготовчого відділення «Відкритий шлях до вищої освіти» у закладах вищої освіти, затвердженого Постановою Кабінету Міністрів України від 10 грудня 2025 р. № 1628, у зв’язку із виникненням підстави: <b>${escapeHtml(reason)}</b>,</p>
    <p style="font-weight:bold;">НАКАЗУЮ:</p>
    <p>1. Скасувати накази про зарахування в частині, що стосується зазначених нижче слухачів підготовчого відділення (усього: <b>${targetStudents.length}</b> осіб):</p>
    <table>
      <thead>
        <tr>
          <th>№</th>
          <th>ПІБ слухача</th>
          <th>ID картки</th>
          <th>Група</th>
          <th>Форма</th>
          <th>Первинний наказ про зарахування</th>
          <th>Дата початку занять</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <p>2. Відповідальній особі з питань ЄДЕБО внести відповідні зміни до ІАС «Підготовче відділення» та припинити дію сертифікатів на державний грант (за наявності).</p>
    <p>3. Контроль за виконанням цього наказу покласти на старшого куратора підготовчого відділення Ісікова Я. А.</p>
    <div class="signs">
      <div><b>Ректор</b></div>
      <div>_______________________ / Анатолій МАЗАРАКІ /</div>
    </div>
  </div>
</body>
</html>`;

    openDocExportWindow(
      `Проєкт наказу № ${orderNumber} про скасування зарахування`,
      html,
      `Проєкт_наказу_скасування_${orderNumber}`
    );
  }

  function openBatchCancelOrderModal(selected, pMap, appMap) {
    const today = new Date().toISOString().slice(0, 10);
    const defaultReason = 'Непочаток навчання без поважних причин протягом 10 календарних днів від дати їх початку (п. 19 Порядку, затвердженого Постановою КМУ № 1628)';

    openModal({
      title: `Сформувати проєкт наказу про скасування зарахування (${selected.length} осіб)`,
      primaryBtnText: 'ПІДПИСАТИ КЕП ТА СФОРМУВАТИ',
      wide: true,
      bodyHtml: `
        <div class="warn-note">
          Для обраних слухачів (<b>${selected.length} осіб</b>) картки буде переведено у статус <b>«Скасовано»</b>, дію державного гранту в <code>grants_finances</code> (за наявності) — <b>автоматично припинено</b>, та відкриється офіційний проєкт наказу ректора ДТЕУ для друку/збереження.
        </div>
        <div class="form-grid">
          <label class="field">Номер проєкту наказу про скасування *
            <input name="cancel_order_number" placeholder="Наприклад: 15-С/ПВ">
          </label>
          <label class="field">Дата наказу *
            <input type="date" name="cancel_order_date" value="${today}">
          </label>
        </div>
        <label class="field">Підстава *
          <input name="cancel_reason" value="${escapeHtml(defaultReason)}">
        </label>
        <p class="error"></p>
      `,
      onPrimaryClick(m) {
        const orderNumber = m.querySelector('[name="cancel_order_number"]').value.trim();
        const orderDate = m.querySelector('[name="cancel_order_date"]').value;
        const reason = m.querySelector('[name="cancel_reason"]').value.trim();
        if (!orderNumber || !orderDate || !reason) {
          m.querySelector('.error').textContent = 'Вкажіть номер, дату та підставу проєкту наказу.';
          return false;
        }

        openKepModal(async signature => {
          for (const s of selected) {
            await updateRow('students_pv', s.id, {
              status: 'Скасовано',
              status_date: orderDate,
              cancel_reason: reason
            });
            await addStatusHistory({
              student_id: s.id,
              status: 'Скасовано',
              event_date: orderDate,
              order_number: orderNumber,
              order_date: orderDate,
              reason,
              notes: `КЕП: ${signature.provider}`
            });
            const grant = grants.find(g => Number(g.student_id) === Number(s.id));
            if (grant) {
              await updateRow('grants_finances', grant.id, {
                diia_status: 'Припинено',
                pfv_notes: `Припинено (скасування зарахування, наказ № ${orderNumber} від ${formatDateUA(orderDate)})`
              });
            }
            await logAudit(
              'attendance_control',
              'BATCH_CANCEL_ORDER_KEP',
              s.id,
              `Скасовано зарахування (проєкт наказу № ${orderNumber} від ${orderDate}). Причина: ${reason}. КЕП: ${signature.provider}`,
              true
            );
          }

          printCancelOrderDraft({
            orderNumber,
            orderDate,
            reason,
            targetStudents: selected,
            pMap,
            appMap
          });

          await loadData();
          draw();
        });
        return true;
      }
    });
  }

  function draw() {
    const pMap = new Map(persons.map(p => [Number(p.id), p]));
    const appMap = new Map(apps.map(a => [Number(a.id), a]));

    const pendingAll = students.filter(s => s.status === 'Навчається' && s.actual_attendance_started !== true);
    const pendingNormal = pendingAll.filter(s => calcDaysSince(s.study_start_date) <= 7);
    const pendingWarn = pendingAll.filter(s => {
      const d = calcDaysSince(s.study_start_date);
      return d >= 8 && d <= 10;
    });
    const pendingOverdue = pendingAll.filter(s => calcDaysSince(s.study_start_date) > 10);

    const steps = ATTENDANCE_STEPS.map((label, i) => ({
      label,
      count: i === 0 ? pendingAll.length
        : i === 1 ? pendingNormal.length
        : i === 2 ? pendingWarn.length
        : pendingOverdue.length
    }));

    const rows = activeStep === 0 ? pendingAll
      : activeStep === 1 ? pendingNormal
      : activeStep === 2 ? pendingWarn
      : pendingOverdue;

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const stepper = renderStepper(steps, activeStep, i => {
      activeStep = i;
      draw();
    });

    const note = document.createElement('div');
    note.className = 'info-note';
    note.style.margin = '4px 0';
    note.innerHTML = 'Моніторинг виконання <b>п. 19 Порядку (Постанова КМУ № 1628)</b>: слухачі у статусі «Навчається», для яких ще не підтверджено фактичний початок занять.';

    const table = renderEdeboTable({
      title: pageTitle,
      columns: [
        { key: 'id', label: 'ID картки' },
        { key: 'full_name', label: 'ПІБ слухача', render: r =>
          `<button type="button" class="person-link" data-person-id="${escapeHtml(r.person_id)}">${escapeHtml(personName(pMap.get(Number(r.person_id))))}</button>` },
        { key: 'group_code', label: 'Навчальна група', render: r =>
          r.group_code ? escapeHtml(r.group_code) : '<span style="color:#d32f2f;">— не призначено</span>' },
        { key: 'study_form', label: 'Форма навчання' },
        { key: 'study_start_date', label: 'Дата початку навчання', render: r => escapeHtml(formatDateUA(r.study_start_date)) },
        { key: 'deadline_date', label: 'Граничний 10-й день', render: r => escapeHtml(addDaysToDateUA(r.study_start_date, 10)) },
        { key: 'days_passed', label: 'Минуло днів', render: r => escapeHtml(calcDaysSince(r.study_start_date)) },
        { key: 'control_status', label: 'Статус контролю строку', render: r => renderAttendanceBadge(r) },
        { key: 'phone', label: 'Контактний телефон', render: r => escapeHtml(pMap.get(Number(r.person_id))?.phone || '—') }
      ],
      rows,
      hideInactive: false,
      actions: [
        { label: 'Масове підтвердження явки на заняття (зняти з контролю)', min: 1, onClick: sel => {
          const today = new Date().toISOString().slice(0, 10);
          openModal({
            title: `Масове підтвердження явки на заняття (${sel.length} слухачів)`,
            primaryBtnText: 'ПІДТВЕРДИТИ',
            bodyHtml: `<label class="field">Дата фактичного приступлення до занять *<input type="date" name="dt" value="${today}"></label>`,
            async onPrimaryClick(m) {
              const dt = m.querySelector('[name="dt"]').value;
              if (!dt) return false;
              for (const s of sel) {
                await updateRow('students_pv', s.id, {
                  actual_attendance_started: true,
                  attendance_started_date: dt
                });
                await addStatusHistory({
                  student_id: s.id,
                  status: 'Початок занять підтверджено',
                  event_date: dt,
                  notes: 'Знято з контролю 10-денного строку'
                });
                await logAudit('attendance_control', 'CONFIRM_ATTENDANCE', s.id, `Підтверджено явку на заняття з ${dt}`);
              }
              await loadData();
              draw();
            }
          });
        }},
        { label: 'Сформувати проєкт наказу про скасування зарахування (КЕП)', min: 1, onClick: sel => {
          openBatchCancelOrderModal(sel, pMap, appMap);
        }}
      ]
    });

    workspace.replaceChildren(titleEl, stepper, note, table);
    bindPersonLinks(workspace, { onRefresh: async () => { await loadData(); draw(); } });
  }

  await loadData();
  draw();
}
