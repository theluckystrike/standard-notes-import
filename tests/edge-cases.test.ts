import { describe, expect, it, vi } from 'vitest';
import { App } from 'obsidian-test-mocks/obsidian';
import { planImport, safeFolder, safeTitle } from '../src/importer';
import StandardNotesImportPlugin, { existingNote } from '../src/main';
import { ImportModal, ReportModal } from '../src/modals';
import manifest from '../manifest.json';

describe('defensive edge cases', () => {
	it('strips UTF-8 BOM from titles and destination folders', () => {
		expect(safeTitle('\uFEFFDaily Plan')).toBe('Daily Plan');
		expect(safeTitle('\uFEFF')).toBe('Untitled');
		expect(safeFolder('\uFEFFStandard Notes/Work')).toBe('Standard Notes/Work');
	});

	it('detects occupied path conflicts when paths use Windows backslashes', () => {
		const backup = {
			items: [{ uuid: 'n1', content_type: 'Note', content: { title: 'Hello', text: 'Body', references: [] } }],
		};
		const plan = planImport(backup, 'Imported/Notes', [], ['Imported\\Notes\\Hello--n1.md']);
		expect(plan.notes).toHaveLength(0);
		expect(plan.issues).toEqual([{ uuid: 'n1', reason: 'Path conflict: Imported/Notes/Hello--n1.md' }]);
	});

	it('ignores CRLF vs LF line-ending differences when previewing changed records', () => {
		const backup = {
			items: [{ uuid: 'n1', content_type: 'Note', content: { title: 'Hello', text: 'Line 1\nLine 2', references: [] } }],
		};
		const existing = [{
			uuid: 'n1',
			path: 'Imported/Hello--n1.md',
			source: { uuid: 'n1', title: 'Hello', text: 'Line 1\r\nLine 2', tags: [] },
		}];
		const plan = planImport(backup, 'Imported', existing, ['Imported/Hello--n1.md'], [], true);
		expect(plan.changed).toHaveLength(0);
	});

	it('ignores notes with blank or whitespace-only source_uuid', () => {
		expect(existingNote('Blank.md', '---\nsource_uuid: ""\nsource_title: Test\nsource_tags: []\n---\nBody')).toBeNull();
		expect(existingNote('Spaces.md', '---\nsource_uuid: "   "\nsource_title: Test\nsource_tags: []\n---\nBody')).toBeNull();
	});

	it('guards readBackup and saveSettings after onunload', async () => {
		const app = App.createConfigured__({ files: { 'backup.json': '{"items":[]}' } });
		const plugin = new StandardNotesImportPlugin(app as never, manifest as never);
		const saveSpy = vi.spyOn(plugin, 'saveData').mockResolvedValue();
		plugin.onunload();
		await expect(plugin.readBackup('backup.json')).rejects.toThrow('unloaded');
		await plugin.saveSettings();
		expect(saveSpy).not.toHaveBeenCalled();
	});

	it('clears stale status text on input change and renders empty-state report cleanly', () => {
		const app = App.createConfigured__({ files: { 'backup.json': '{"items":[]}' } });
		const plugin = new StandardNotesImportPlugin(app as never, manifest as never);
		const modal = new ImportModal(plugin);
		modal.open();
		const status = modal.contentEl.querySelector('.sni-status');
		expect(status?.getAttribute('aria-live')).toBe('polite');
		if (status) status.textContent = 'Previous error';
		const dest = modal.contentEl.querySelector<HTMLInputElement>('input[data-field="destination"]');
		expect(dest).not.toBeNull();
		if (dest) {
			dest.value = 'Imported/Updated';
			dest.dispatchEvent(new Event('input'));
		}
		expect(status?.textContent).toBe('');
		modal.close();

		const report = new ReportModal(plugin, { notes: [], issues: [], changed: [] }, false);
		report.open();
		expect(report.contentEl.querySelector('.sni-summary')?.getAttribute('aria-live')).toBe('polite');
		expect(report.contentEl.querySelector('.sni-empty')?.textContent).toContain('No new notes');
		const region = report.contentEl.querySelector('.sni-report');
		expect(region?.getAttribute('role')).toBe('region');
		expect(region?.getAttribute('aria-label')).toBe('Import report details');
		expect(region?.getAttribute('tabindex')).toBe('0');
		report.close();
	});

	it('adds ARIA labels and runs backup check when pressing Enter in destination input', async () => {
		const app = App.createConfigured__({ files: { 'backup.json': '{"items":[]}' } });
		const plugin = new StandardNotesImportPlugin(app as never, manifest as never);
		const showReportSpy = vi.spyOn(plugin, 'showReport').mockImplementation(() => undefined);
		const modal = new ImportModal(plugin);
		modal.onOpen();
		const select = modal.contentEl.querySelector<HTMLSelectElement>('select[data-field="backup"]');
		const dest = modal.contentEl.querySelector<HTMLInputElement>('input[data-field="destination"]');
		expect(select?.getAttribute('aria-label')).toBe('Backup file');
		expect(dest?.getAttribute('aria-label')).toBe('Destination folder');
		dest?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
		expect(modal.contentEl.getAttribute('aria-busy')).toBe('true');
		await vi.waitFor(() => expect(showReportSpy).toHaveBeenCalledTimes(1));
		expect(modal.contentEl.getAttribute('aria-busy')).toBe('false');
		modal.close();
		expect(modal.contentEl.getAttribute('aria-busy')).toBeNull();
	});

	it('skips unreadable markdown files during inspectBackup instead of failing the import check', async () => {
		const app = App.createConfigured__({
			files: {
				'broken.md': 'content',
				'good.md': '---\nsource_uuid: u-existing\nsource_title: Existing\nsource_tags: []\n---\nBody',
			},
		});
		const plugin = new StandardNotesImportPlugin(app as never, manifest as never);
		const origRead = app.vault.read.bind(app.vault);
		vi.spyOn(app.vault, 'read').mockImplementation(async (file) => {
			if (file.path === 'broken.md') throw new Error('EACCES');
			return origRead(file);
		});
		const backup = {
			items: [
				{ uuid: 'u-existing', content_type: 'Note', content: { title: 'Existing', text: 'Body', references: [] } },
				{ uuid: 'u-new', content_type: 'Note', content: { title: 'Fresh', text: 'New body', references: [] } },
			],
		};
		const plan = await plugin.inspectBackup(backup, 'Imported');
		expect(plan.notes.map((n) => n.uuid)).toEqual(['u-new']);
	});
});
