// @flow
/**
 * Exports an Android project that runs the game with the Rust + Bevy engine.
 *
 * The ZIP holds the project files (copied from `public/bevy-template`), the
 * scene written by `BevySceneBuilder`, the models and sounds of the scene, and
 * either:
 * - the compiled engine (`.so` files served by the editor in
 *   `public/bevy-libs`), or
 * - the Rust source of the engine (`public/bevy-source`), when the source ZIP
 *   is asked for.
 */
import * as React from 'react';
import { Trans } from '@lingui/macro';
import RaisedButton from '../../UI/RaisedButton';
import {
  type UrlFileDescriptor,
  type TextFileDescriptor,
  type BlobFileDescriptor,
  downloadUrlFilesToBlobFiles,
  archiveFiles,
} from '../../Utils/BrowserArchiver';
import {
  type ExportFlowProps,
  type ExportPipeline,
  type ExportPipelineContext,
} from '../ExportPipeline.flow';
import {
  BlobDownloadUrlHolder,
  openBlobDownloadUrl,
} from '../../Utils/BlobDownloadUrlHolder';
import {
  ExplanationHeader,
  DoneFooter,
  ExportFlow,
} from '../GenericExporters/BevyExport';
import {
  buildBevyScenes,
  buildBevySceneBundle,
} from '../BevyExport/BevySceneBuilder';
import {
  convertSoundsToOgg,
  renameSoundsInScene,
} from '../BevyExport/BevyAudioConverter';
import { KNOWN_EXTENSIONS } from '../BevyExport/BevyExtensionSupport';

const exportPipelineName = 'browser-bevy';

// The scene file is read by the Java activity and given to the engine.
const SCENE_FILE_PATH = 'app/src/main/assets/game/scene.json';

// Files of the Android project, relative to the exported folder. They are
// served by the editor itself (see `public/bevy-template`).
const TEMPLATE_FILES = [
  'build.gradle',
  'settings.gradle',
  'gradle.properties',
  'gradle/libs.versions.toml',
  'gradlew',
  'gradlew.bat',
  'gradle/wrapper/gradle-wrapper.properties',
  'app/build.gradle',
  'app/src/main/AndroidManifest.xml',
  'app/src/main/java/com/gdevelop/bevy/MainActivity.java',
  'app/src/main/res/values/styles.xml',
  'build-apk.sh',
  'README.txt',
];

// The Gradle wrapper jar is a binary file: it is copied like the engine.
const WRAPPER_JAR_PATH = 'gradle/wrapper/gradle-wrapper.jar';

// Files only put in the source ZIP (see `public/bevy-source`).
const SOURCE_FILES = [
  'Cargo.toml',
  'src/lib.rs',
  'src/game.rs',
  'src/events.rs',
  'src/expr.rs',
  'src/audio.rs',
  'src/behaviors.rs',
  'build-rust.sh',
  'README-RUST.txt',
];

const ENGINE_VERSION = '1.5';

const TEMPLATE_FOLDER = 'bevy-template/';
const SOURCE_FOLDER = 'bevy-source/';

const OUTPUT_DIR = '/export/';

type ExportState = {|
  include32Bit: boolean,
  includeSource: boolean,
  hardwareAcceleration: boolean,
  fullscreen: boolean,
  convertSoundsToOgg: boolean,
  archiveName: string,
|};

const REPORT_FILE_PATH = 'EXPORT-REPORT.txt';

type ExportReport = {|
  text: string,
  notes: Array<string>,
|};

type PreparedExporter = null;

type TextAndUrlFiles = {|
  textFiles: Array<TextFileDescriptor>,
  urlFiles: Array<UrlFileDescriptor>,
|};

type ExportOutput = {|
  compiled: TextAndUrlFiles,
  source: ?TextAndUrlFiles,
  report: ExportReport,
|};

type DownloadedFiles = {|
  textFiles: Array<TextFileDescriptor>,
  blobFiles: Array<BlobFileDescriptor>,
|};

type ResourcesDownloadOutput = {|
  compiled: DownloadedFiles,
  source: ?DownloadedFiles,
  report: ExportReport,
|};

type CompressionOutput = {|
  compiled: Blob,
  source: ?Blob,
  report: ExportReport,
|};

const getEditorAssetUrl = (relativePath: string): string =>
  new URL(relativePath, document.baseURI || window.location.href).toString();

const fetchEditorText = async (relativePath: string): Promise<string> => {
  const url = getEditorAssetUrl(relativePath);
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(
      `Cannot read "${url}" (status ${
        response.status
      }). The editor is missing the Android project template files.`
    );
  }
  return response.text();
};

const slugify = (name: string): string => {
  const slug = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return slug || 'game';
};

const toFileBaseName = (name: string): string => {
  const baseName = name
    .replace(/[^A-Za-z0-9-_ ]/g, '')
    .trim()
    .replace(/\s+/g, '-');
  return baseName || 'game';
};

const replaceAll = (text: string, replacements: { [string]: string }): string =>
  Object.keys(replacements).reduce(
    (result, key) => result.split(key).join(replacements[key]),
    text
  );

const getOrientation = (project: gdProject): string => {
  switch (project.getOrientation()) {
    case 'portrait':
      return 'sensorPortrait';
    case 'landscape':
      return 'sensorLandscape';
    default:
      return 'fullSensor';
  }
};

const sourceArchiveName = (archiveName: string): string =>
  archiveName.replace(/\.zip$/, '-source.zip');

const reportSection = (title: string, items: Array<string>): string =>
  items.length === 0
    ? `${title}: none\n\n`
    : `${title} (${items.length}):\n${items
        .map(item => `  - ${item}`)
        .join('\n')}\n\n`;

/**
 * Makes the text file that says what the Rust project runs and what it does
 * not run, and the short lines shown under the download buttons.
 */
const buildExportReport = ({
  project,
  scenes,
  audioResult,
  convertSoundsToOgg,
}: {|
  project: gdProject,
  scenes: Array<any>,
  audioResult: any,
  convertSoundsToOgg: boolean,
|}): ExportReport => {
  const notes = [];
  if (audioResult && audioResult.converted.length > 0) {
    notes.push(
      `${audioResult.converted.length} sound(s) converted to OGG on this device`
    );
  }
  if (audioResult && audioResult.failed.length > 0) {
    notes.push(
      `${
        audioResult.failed.length
      } sound(s) could not be read and keep their format`
    );
  }

  // The report sums what the export does not run in all the scenes.
  const skipped = new Set();
  const skippedEvents = new Set();
  const skippedExpressions = new Set();
  const skippedFeatures = new Set();
  const supportedExtensions = new Set();
  scenes.forEach(scene => {
    scene.skipped.forEach((item: string) => skipped.add(item));
    scene.skippedEvents.forEach((item: string) => skippedEvents.add(item));
    scene.skippedExpressions.forEach((item: string) =>
      skippedExpressions.add(item)
    );
    (scene.skippedFeatures || []).forEach((item: string) =>
      skippedFeatures.add(item)
    );
    scene.supportedExtensions.forEach((item: string) =>
      supportedExtensions.add(item)
    );
  });

  if (skippedEvents.size > 0) {
    notes.push(
      `${
        skippedEvents.size
      } instruction or event type(s) are not in the Rust engine`
    );
  }
  if (skipped.size > 0) {
    notes.push(
      `${
        skipped.size
      } object(s) are not exported (the Rust player draws 3D objects)`
    );
  }
  if (skippedExpressions.size > 0) {
    notes.push(
      `${skippedExpressions.size} extension expression(s) are not evaluated`
    );
  }
  if (skippedFeatures.size > 0) {
    notes.push(
      `${skippedFeatures.size} scene feature(s) are not drawn (sky, animations)`
    );
  }

  const knownExtension = (id: string) =>
    KNOWN_EXTENSIONS.find(extension => extension.id === id);
  // An extension put on an object is listed as used, even when the player does
  // not run it: only the ones with support are said to run.
  const runningExtensions = Array.from(supportedExtensions).filter(
    (id: string) => {
      const known = knownExtension(id);
      return !known || known.support !== 'none';
    }
  );
  const extensionSupport = runningExtensions.map((id: string) => {
    const known = knownExtension(id);
    return known
      ? `${id} (${known.support}) - ${known.note}`
      : `${id} (partial) - only the instructions listed above run`;
  });

  const text = [
    'GDevelop -> Rust + Bevy export report',
    '',
    `Project: ${project.getName()}`,
    `Scenes: ${scenes.length}`,
    ...scenes.map(
      scene =>
        `  - ${scene.sceneName} (${scene.mode}) - ${scene.eventCount} event(s)`
    ),
    '',
    convertSoundsToOgg
      ? audioResult
        ? `Sounds converted to OGG: ${audioResult.converted.length}`
        : 'Sounds converted to OGG: nothing to convert'
      : 'Sounds converted to OGG: no (option turned off)',
    audioResult && audioResult.skipped.length > 0
      ? `Sounds already OGG: ${audioResult.skipped.length}`
      : '',
    '',
    reportSection('Objects not exported', Array.from(skipped)),
    reportSection(
      'Instructions and event types not run by the Rust engine',
      Array.from(skippedEvents)
    ),
    reportSection(
      'Expressions of extensions not evaluated by the Rust engine',
      Array.from(skippedExpressions)
    ),
    reportSection('Features not exported', Array.from(skippedFeatures)),
    reportSection('Extensions the export runs', extensionSupport),
    reportSection(
      'Extensions of GDevelop not in the Rust export',
      KNOWN_EXTENSIONS.filter(
        extension =>
          extension.support !== 'full' &&
          runningExtensions.indexOf(extension.id) === -1
      ).map(extension => `${extension.id} (${extension.support})`)
    ),
    audioResult && audioResult.failed.length > 0
      ? reportSection('Sounds kept unchanged', audioResult.failed)
      : '',
  ]
    .filter(line => line !== '')
    .join('\n');

  return { text, notes };
};

export const browserBevyExportPipeline: ExportPipeline<
  ExportState,
  PreparedExporter,
  ExportOutput,
  ResourcesDownloadOutput,
  CompressionOutput
> = {
  name: exportPipelineName,
  packageNameWarningType: 'mobile',

  getInitialExportState: (project: gdProject) => ({
    include32Bit: false,
    includeSource: false,
    hardwareAcceleration: true,
    fullscreen: true,
    convertSoundsToOgg: true,
    archiveName: `${toFileBaseName(project.getName())}-android-bevy.zip`,
  }),

  canLaunchBuild: () => true,

  isNavigationDisabled: () => false,

  renderHeader: ({ exportState, updateExportState, exportStep }) => (
    <ExplanationHeader
      include32Bit={exportState.include32Bit}
      includeSource={exportState.includeSource}
      hardwareAcceleration={exportState.hardwareAcceleration}
      fullscreen={exportState.fullscreen}
      convertSoundsToOgg={exportState.convertSoundsToOgg}
      disabled={exportStep !== ''}
      onChangeInclude32Bit={include32Bit =>
        updateExportState(previousState => ({
          ...previousState,
          include32Bit,
        }))
      }
      onChangeIncludeSource={includeSource =>
        updateExportState(previousState => ({
          ...previousState,
          includeSource,
        }))
      }
      onChangeHardwareAcceleration={hardwareAcceleration =>
        updateExportState(previousState => ({
          ...previousState,
          hardwareAcceleration,
        }))
      }
      onChangeFullscreen={fullscreen =>
        updateExportState(previousState => ({
          ...previousState,
          fullscreen,
        }))
      }
      onChangeConvertSoundsToOgg={convertSoundsToOgg =>
        updateExportState(previousState => ({
          ...previousState,
          convertSoundsToOgg,
        }))
      }
    />
  ),

  renderExportFlow: (props: ExportFlowProps) => (
    <ExportFlow {...props} exportPipelineName={exportPipelineName} />
  ),

  // Nothing to prepare: the engine and the templates are static files.
  prepareExporter: (
    context: ExportPipelineContext<ExportState>
  ): Promise<PreparedExporter> => Promise.resolve(null),

  launchExport: async (
    context: ExportPipelineContext<ExportState>
  ): Promise<ExportOutput> => {
    const { project, exportState } = context;
    const folderName = exportState.archiveName.replace(/\.zip$/, '');
    const sourceFolderName = sourceArchiveName(exportState.archiveName).replace(
      /\.zip$/,
      ''
    );
    const basePath = `${OUTPUT_DIR}${folderName}/`;
    const sourceBasePath = `${OUTPUT_DIR}${sourceFolderName}/`;

    // Every scene of the project is exported, each with its own saved
    // 2D/3D mode. The player switches between them during the game.
    const scenes = await buildBevyScenes({ project });
    scenes.forEach(scene => {
      if (scene.skipped.length > 0) {
        console.info(
          `Bevy export (${scene.sceneName}): objects not exported yet:`,
          scene.skipped.join(', ')
        );
      }
      if (scene.skippedEvents.length > 0) {
        console.info(
          `Bevy export (${
            scene.sceneName
          }): events or instructions not exported yet:`,
          scene.skippedEvents.join(', ')
        );
      }
    });

    // The Rust player reads WAV and OGG Vorbis. Other formats (MP3, M4A...)
    // are decoded and turned into OGG here, on the device.
    const audioResult = {
      converted: [],
      failed: [],
      skipped: [],
    };
    const exportedScenes = [];
    for (const scene of scenes) {
      let sceneJson = scene.sceneJson;
      let sceneSounds = scene.sounds;
      if (exportState.convertSoundsToOgg && scene.sounds.length > 0) {
        const converted = await convertSoundsToOgg(
          scene.sounds,
          context.updateStepProgress
        );
        sceneJson = renameSoundsInScene(
          scene.sceneJson,
          scene.sounds,
          converted.sounds
        );
        sceneSounds = converted.sounds;
        audioResult.converted.push(...converted.converted);
        audioResult.failed.push(...converted.failed);
        audioResult.skipped.push(...converted.skipped);
      }
      exportedScenes.push({ ...scene, sceneJson, sounds: sceneSounds });
    }
    const sceneJson = buildBevySceneBundle(exportedScenes);

    // The models and the sounds of every scene are copied once.
    const modelFilesByPath = new Map();
    const soundFilesByPath = new Map();
    exportedScenes.forEach(scene => {
      scene.models.forEach(model =>
        modelFilesByPath.set(model.filePath, model)
      );
      scene.sounds.forEach(sound =>
        soundFilesByPath.set(sound.filePath, sound)
      );
    });
    const sceneModels = Array.from(modelFilesByPath.values());
    const sceneSounds = Array.from(soundFilesByPath.values());

    const templateTexts = await Promise.all(
      TEMPLATE_FILES.map(relativePath =>
        fetchEditorText(TEMPLATE_FOLDER + relativePath)
      )
    );

    const gameName = project.getName();
    const abis = exportState.include32Bit
      ? ['arm64-v8a', 'armeabi-v7a']
      : ['arm64-v8a'];
    const replacements = {
      __GAME_NAME__: gameName
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;'),
      __GAME_SLUG__: slugify(gameName),
      __PACKAGE_ID__: `com.gdevelop.bevy.${slugify(gameName)}`,
      __ORIENTATION__: getOrientation(project),
      __ABI_FILTERS__: abis.map(abi => `'${abi}'`).join(', '),
      __VERSION_NAME__: '1.0',
      __ENGINE_VERSION__: ENGINE_VERSION,
      __HARDWARE_ACCELERATED__: exportState.hardwareAcceleration
        ? 'true'
        : 'false',
      __FULLSCREEN__: exportState.fullscreen ? 'true' : 'false',
    };

    const report = buildExportReport({
      project,
      scenes: exportedScenes,
      audioResult,
      convertSoundsToOgg: exportState.convertSoundsToOgg,
    });

    const buildProjectFiles = (
      targetPath: string
    ): Array<TextFileDescriptor> => {
      const textFiles: Array<TextFileDescriptor> = TEMPLATE_FILES.map(
        (relativePath, index) => ({
          filePath: targetPath + relativePath,
          text: replaceAll(templateTexts[index], replacements),
        })
      );
      textFiles.push({
        filePath: targetPath + SCENE_FILE_PATH,
        text: sceneJson,
      });
      textFiles.push({
        filePath: targetPath + REPORT_FILE_PATH,
        text: report.text,
      });
      return textFiles;
    };

    const modelFiles = (targetPath: string): Array<UrlFileDescriptor> =>
      sceneModels.map(model => ({
        filePath: `${targetPath}app/src/main/assets/game/${model.filePath}`,
        url: model.url,
      }));

    const soundFiles = (targetPath: string): Array<UrlFileDescriptor> =>
      sceneSounds.map(sound => ({
        filePath: `${targetPath}app/src/main/assets/game/${sound.filePath}`,
        url: sound.url,
      }));

    // The compiled engine, one file per CPU, and the Gradle wrapper jar. Both
    // ZIPs get them, so the source ZIP also builds an APK as it is.
    const binaryFiles = (targetPath: string): Array<UrlFileDescriptor> => {
      const files: Array<UrlFileDescriptor> = abis.map(abi => ({
        filePath: `${targetPath}app/src/main/jniLibs/${abi}/libgdevelop_bevy.so`,
        url: getEditorAssetUrl(`bevy-libs/${abi}/libgdevelop_bevy.so`),
      }));
      files.push({
        filePath: `${targetPath}${WRAPPER_JAR_PATH}`,
        url: getEditorAssetUrl(TEMPLATE_FOLDER + WRAPPER_JAR_PATH),
      });
      return files;
    };

    const compiledTextFiles = buildProjectFiles(basePath);
    const compiledUrlFiles: Array<UrlFileDescriptor> = [
      ...modelFiles(basePath),
      ...soundFiles(basePath),
      ...binaryFiles(basePath),
    ];

    let source: ?TextAndUrlFiles = null;
    if (exportState.includeSource) {
      const sourceTexts = await Promise.all(
        SOURCE_FILES.map(relativePath =>
          fetchEditorText(SOURCE_FOLDER + relativePath)
        )
      );
      const sourceTextFiles = buildProjectFiles(sourceBasePath);
      SOURCE_FILES.forEach((relativePath, index) => {
        sourceTextFiles.push({
          filePath: `${sourceBasePath}rust/${relativePath}`,
          text: sourceTexts[index],
        });
      });
      source = {
        textFiles: sourceTextFiles,
        urlFiles: [
          ...modelFiles(sourceBasePath),
          ...soundFiles(sourceBasePath),
          ...binaryFiles(sourceBasePath),
        ],
      };
    }

    return {
      compiled: { textFiles: compiledTextFiles, urlFiles: compiledUrlFiles },
      source,
      report,
    };
  },

  launchResourcesDownload: async (
    context: ExportPipelineContext<ExportState>,
    { compiled, source, report }: ExportOutput
  ): Promise<ResourcesDownloadOutput> => {
    const download = (files: TextAndUrlFiles): Promise<DownloadedFiles> =>
      downloadUrlFilesToBlobFiles({
        urlFiles: files.urlFiles,
        onProgress: context.updateStepProgress,
      }).then(blobFiles => ({ blobFiles, textFiles: files.textFiles }));

    return {
      compiled: await download(compiled),
      source: source ? await download(source) : null,
      report,
    };
  },

  launchCompression: async (
    context: ExportPipelineContext<ExportState>,
    { compiled, source, report }: ResourcesDownloadOutput
  ): Promise<CompressionOutput> => {
    const archive = (files: DownloadedFiles): Promise<Blob> =>
      archiveFiles({
        blobFiles: files.blobFiles,
        textFiles: files.textFiles,
        basePath: OUTPUT_DIR,
        onProgress: context.updateStepProgress,
      });

    return {
      compiled: await archive(compiled),
      source: source ? await archive(source) : null,
      report,
    };
  },

  renderDoneFooter: ({ compressionOutput, exportState }) => {
    return (
      <DoneFooter
        notes={compressionOutput.report.notes}
        renderGameButton={() => (
          <BlobDownloadUrlHolder blob={compressionOutput.compiled}>
            {blobDownloadUrl => (
              <RaisedButton
                primary
                onClick={() =>
                  openBlobDownloadUrl(blobDownloadUrl, exportState.archiveName)
                }
                label={<Trans>Download the compiled Android project</Trans>}
              />
            )}
          </BlobDownloadUrlHolder>
        )}
        renderSourceButton={
          compressionOutput.source
            ? () => (
                <BlobDownloadUrlHolder blob={compressionOutput.source}>
                  {blobDownloadUrl => (
                    <RaisedButton
                      onClick={() =>
                        openBlobDownloadUrl(
                          blobDownloadUrl,
                          sourceArchiveName(exportState.archiveName)
                        )
                      }
                      label={<Trans>Download the Rust source project</Trans>}
                    />
                  )}
                </BlobDownloadUrlHolder>
              )
            : null
        }
      />
    );
  },
};
