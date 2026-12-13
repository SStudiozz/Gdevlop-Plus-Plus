// @flow
/**
 * Settings used by the built-in loading screen when the game switches from a
 * scene to another.
 *
 * They are stored as project extension properties (which are saved with the
 * project and exported to the game data) so that they are available both in
 * the editor and in the game runtime, without requiring a new core class.
 */

export const loadingScreenTransitionsExtensionName = 'LoadingScreenTransitions';

export const loadingScreenTransitionsPropertyNames = {
  showOnSceneChange: 'showOnSceneChange',
  minimumDuration: 'minimumDuration',
  text: 'text',
  textColor: 'textColor',
};

export type LoadingScreenTransitionsSettings = {|
  showOnSceneChange: boolean,
  minimumDuration: number,
  text: string,
  textColor: number,
|};

export const defaultLoadingScreenTransitionsSettings: LoadingScreenTransitionsSettings = {
  showOnSceneChange: true,
  minimumDuration: 0.4,
  text: '',
  textColor: 0xffffff,
};

const getProperty = (project: gdProject, propertyName: string): ?string => {
  const extensionProperties = project.getExtensionProperties();
  if (
    !extensionProperties.hasProperty(
      loadingScreenTransitionsExtensionName,
      propertyName
    )
  ) {
    return null;
  }
  return extensionProperties.getValue(
    loadingScreenTransitionsExtensionName,
    propertyName
  );
};

const setProperty = (
  project: gdProject,
  propertyName: string,
  value: string
): void => {
  project
    .getExtensionProperties()
    .setValue(loadingScreenTransitionsExtensionName, propertyName, value);
};

export const getLoadingScreenTransitionsSettings = (
  project: gdProject
): LoadingScreenTransitionsSettings => {
  const showOnSceneChange = getProperty(
    project,
    loadingScreenTransitionsPropertyNames.showOnSceneChange
  );
  const minimumDuration = getProperty(
    project,
    loadingScreenTransitionsPropertyNames.minimumDuration
  );
  const text = getProperty(project, loadingScreenTransitionsPropertyNames.text);
  const textColor = getProperty(
    project,
    loadingScreenTransitionsPropertyNames.textColor
  );

  const parsedMinimumDuration =
    minimumDuration === null ? NaN : parseFloat(minimumDuration);
  const parsedTextColor = textColor === null ? NaN : parseInt(textColor, 10);

  return {
    showOnSceneChange:
      showOnSceneChange === null ? true : showOnSceneChange !== 'false',
    minimumDuration: isNaN(parsedMinimumDuration)
      ? defaultLoadingScreenTransitionsSettings.minimumDuration
      : Math.max(0, parsedMinimumDuration),
    text: text === null ? '' : text,
    textColor: isNaN(parsedTextColor)
      ? defaultLoadingScreenTransitionsSettings.textColor
      : parsedTextColor,
  };
};

export const setLoadingScreenTransitionsSettings = (
  project: gdProject,
  settings: LoadingScreenTransitionsSettings
): void => {
  setProperty(
    project,
    loadingScreenTransitionsPropertyNames.showOnSceneChange,
    settings.showOnSceneChange ? 'true' : 'false'
  );
  setProperty(
    project,
    loadingScreenTransitionsPropertyNames.minimumDuration,
    String(settings.minimumDuration)
  );
  setProperty(
    project,
    loadingScreenTransitionsPropertyNames.text,
    settings.text
  );
  setProperty(
    project,
    loadingScreenTransitionsPropertyNames.textColor,
    String(settings.textColor)
  );
};
