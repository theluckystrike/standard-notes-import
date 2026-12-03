import { describe, expect, it, vi } from 'vitest';
import { App } from 'obsidian-test-mocks/obsidian';
import { planImport, safeFolder, safeTitle } from '../src/importer';
import StandardNotesImportPlugin, { existingNote } from '../src/main';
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
});
