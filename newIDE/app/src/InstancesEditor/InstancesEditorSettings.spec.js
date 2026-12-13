// @flow
import {
  prepareInstancesEditorSettings,
} from './InstancesEditorSettings';

describe('InstancesEditorSettings', () => {
  it('preserves a saved 3D mode instead of resetting it', () => {
    const settings = prepareInstancesEditorSettings(
      { gameEditorMode: 'embedded-game', editorMode: '3d-editor' },
      800
    );
    expect(settings.gameEditorMode).toBe('embedded-game');
    expect(settings.editorMode).toBe('3d-editor');
  });

  it('preserves a saved 2D mode instead of resetting it', () => {
    const settings = prepareInstancesEditorSettings(
      { gameEditorMode: 'instances-editor', editorMode: '2d-editor' },
      800
    );
    expect(settings.gameEditorMode).toBe('instances-editor');
    expect(settings.editorMode).toBe('2d-editor');
  });

  it('defaults old saved projects without an explicit mode to 2D for 2D editors', () => {
    const settings = prepareInstancesEditorSettings(
      { gameEditorMode: 'instances-editor' },
      800
    );
    expect(settings.editorMode).toBe('2d-editor');
  });

  it('defaults old saved projects without an explicit mode to 3D for 3D editors', () => {
    const settings = prepareInstancesEditorSettings(
      { gameEditorMode: 'embedded-game' },
      800
    );
    expect(settings.editorMode).toBe('3d-editor');
  });
});