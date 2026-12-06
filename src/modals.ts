import { Modal, Notice, Setting } from 'obsidian';
import { isPro, PRO_PREVIEW, proNotice } from './pro';
import type StandardNotesImportPlugin from './main';
import { formatReportMarkdown, type ImportPlan } from './importer';

export class ImportModal extends Modal {
 private path = '';
 private folder: string;
 private closed = false;
 private busy = false;
 constructor(private plugin: StandardNotesImportPlugin) {
  super(plugin.app);
  this.folder = plugin.settings.destination;
 }
 onOpen(): void {
  this.closed = false;
  this.busy = false;
  this.setTitle('Import a decrypted backup');
  this.contentEl.addClass('standard-notes-import');
  this.contentEl.createEl('p', { text: 'Select a decrypted .json or .txt backup in this vault. Encrypted notes and unsupported editors are skipped. Existing notes keep their text.' });
  const files = this.app.vault.getFiles().filter((f) => ['json', 'txt'].includes(f.extension.toLowerCase())).sort((a, b) => a.path.localeCompare(b.path));
  this.path = (files.find((f) => f.name === 'Standard Notes Backup and Import File.txt') ?? files.find((f) => f.extension.toLowerCase() === 'json') ?? files[0])?.path ?? '';
  if (!files.length) this.contentEl.createEl('p', { text: 'Put a decrypted .json or .txt backup in your vault, then open this command again.' });
  const status = this.contentEl.createEl('p', { cls: 'sni-status', attr: { role: 'status', 'aria-live': 'polite' } });
  const actionButtons: Array<{ setDisabled: (disabled: boolean) => unknown }> = [];
  const setBusy = (active: boolean, message = ''): void => {
   this.busy = active;
   this.contentEl.setAttribute('aria-busy', active ? 'true' : 'false');
   if (message || active) status.setText(message);
   const disabled = active || !this.path;
   for (const btn of actionButtons) btn.setDisabled(disabled);
  };
  let runCheck: () => Promise<void> = async () => undefined;
  new Setting(this.contentEl).setName('Backup file').addDropdown((d) => {
   d.addOptions(Object.fromEntries(files.map((f) => [f.path, f.path]))).setValue(this.path).onChange((v) => {
    this.path = v;
    status.setText('');
    if (!this.busy) for (const btn of actionButtons) btn.setDisabled(!this.path);
   });
   d.selectEl.dataset.field = 'backup';
   d.selectEl.setAttribute('aria-label', 'Backup file');
  });
  new Setting(this.contentEl).setName('Destination folder').setDesc('New notes use this folder. Pro tag rules can select another folder.').addText((t) => {
   t.setValue(this.folder).onChange((v) => { this.folder = v; status.setText(''); });
   t.inputEl.dataset.field = 'destination';
   t.inputEl.setAttribute('aria-label', 'Destination folder');
   t.inputEl.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || this.busy || !this.path) return;
    event.preventDefault();
    void runCheck();
   });
  });
  this.contentEl.appendChild(status);
  runCheck = async (): Promise<void> => {
   if (this.busy || !this.path) return;
   setBusy(true, 'Checking backup...');
   try {
    const plan = await this.plugin.inspectBackup(await this.plugin.readBackup(this.path), this.folder);
    if (!this.closed) {
     setBusy(false, '');
     this.plugin.showReport(plan);
    }
   } catch (e) {
    if (!this.closed) setBusy(false, e instanceof Error ? e.message : String(e));
   }
  };
  new Setting(this.contentEl).setName('Check the backup').setDesc('The free report lists new paths and skipped records. The pro preview also shows changed source records.').addButton((b) => {
   actionButtons.push(b);
   b.setButtonText('Check backup').setDisabled(!this.path).onClick(() => runCheck());
  }).addButton((b) => {
   actionButtons.push(b);
   b.setButtonText('Preview changes (pro)').setDisabled(!this.path).onClick(async () => {
    // A free user gets the shared Pro notice. No backup is read and no preview opens.
    if (!isPro()) { proNotice(PRO_PREVIEW); return; }
    if (this.busy || !this.path) return;
    setBusy(true, 'Checking backup...');
    try {
     const plan = await this.plugin.inspectBackup(await this.plugin.readBackup(this.path), this.folder, true);
     if (!this.closed) {
      setBusy(false, '');
      this.plugin.showReport(plan);
     }
    } catch (e) {
     if (!this.closed) setBusy(false, e instanceof Error ? e.message : String(e));
    }
   });
  });
  new Setting(this.contentEl).setName('Create new notes').setDesc('The backup stays in place. Repeat imports skip source identifiers found in vault properties.').addButton((b) => {
   actionButtons.push(b);
   b.setButtonText('Import notes').setCta().setDisabled(!this.path).onClick(async () => {
    if (this.busy || !this.path) return;
    setBusy(true, 'Importing notes...');
    try {
     const plan = await this.plugin.importBackup(await this.plugin.readBackup(this.path), this.folder);
     if (!this.closed) {
      setBusy(false, '');
      this.close();
     }
     this.plugin.showReport(plan, true);
    } catch (e) {
     if (!this.closed) setBusy(false, e instanceof Error ? e.message : String(e));
    }
   });
   b.buttonEl.dataset.action = 'import';
  });
 }
 onClose(): void { this.closed = true; this.busy = false; this.contentEl.removeAttribute('aria-busy'); this.contentEl.empty(); this.plugin.forgetModal(this); }
}

export class ReportModal extends Modal {
 constructor(private plugin: StandardNotesImportPlugin, private plan: ImportPlan, private imported: boolean) { super(plugin.app); }
 onOpen(): void {
  this.setTitle(this.imported ? 'Standard Notes import report' : 'Standard Notes backup check');
  const el = this.contentEl;
  el.addClass('standard-notes-import');
  const n = this.plan.notes.length;
  const i = this.plan.issues.length;
  const c = this.plan.changed.length;
  el.createEl('p', {
   text: `${this.imported ? 'Created' : 'Ready'}: ${n} ${n === 1 ? 'note' : 'notes'}. Report ${i === 1 ? 'entry' : 'entries'}: ${i}. Changed ${c === 1 ? 'record' : 'records'}: ${c}.`,
   cls: 'sni-summary',
   attr: { 'aria-live': 'polite' },
  });
  el.createEl('p', { text: this.imported ? 'The backup and existing notes stay in place.' : 'This check writes no notes. Changed records are for review; version 1 does not merge updates.' });
  const rows = el.createDiv({ cls: 'sni-report', attr: { role: 'region', 'aria-label': 'Import report details', tabindex: '0' } });
  if (n === 0 && i === 0 && c === 0) rows.createEl('p', { text: 'No new notes, issues, or changed records found in this backup.', cls: 'sni-empty' });
  for (const note of this.plan.notes) {
   const row = rows.createDiv({ cls: 'sni-row' });
   row.createEl('strong', { text: note.title || '(empty title)' });
   row.createDiv({ text: note.path });
   row.createEl('small', { text: `UUID ${note.uuid} · Tags: ${note.tags.join(', ') || '(none)'}` });
  }
  if (isPro()) for (const change of this.plan.changed) {
   const block = rows.createEl('details', { cls: 'sni-change' });
   block.createEl('summary', { text: `Changed: ${change.path}` });
   const comparison = block.createDiv({ cls: 'sni-comparison' });
   for (const [label, record] of [['Existing vault record', change.before], ['New backup record', change.after]] as const) {
    const column = comparison.createDiv({ cls: 'sni-column' });
    column.createEl('strong', { text: label });
    if (!record) { column.createEl('p', { text: 'Source properties are incomplete.' }); continue; }
    column.createEl('p', { text: `Title: ${record.title}` });
    column.createEl('small', { text: `Tags: ${record.tags.join(', ') || '(none)'} · Created: ${record.createdAt ?? '(none)'} · Updated: ${record.updatedAt ?? '(none)'}` });
    column.createEl('pre', { text: record.text });
   }
  }
  for (const issue of this.plan.issues) rows.createEl('p', { text: `${issue.uuid}: ${issue.reason}`, cls: 'sni-issue' });
  new Setting(el)
   .addButton((b) => {
    b.setButtonText('Copy report').onClick(async () => {
     const text = formatReportMarkdown(this.plan, this.imported, isPro());
     try {
      await navigator.clipboard.writeText(text);
      new Notice('Copied report to clipboard.');
     } catch {
      new Notice('Could not copy report to clipboard.');
     }
    });
    b.buttonEl.dataset.action = 'copy-report';
   })
   .addButton((b) => b.setButtonText('Close report').onClick(() => this.close()));
 }
 onClose(): void { this.contentEl.empty(); this.plugin.forgetModal(this); }
}
