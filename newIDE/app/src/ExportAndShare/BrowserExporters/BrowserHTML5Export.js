// @flow
import * as React from 'react';
import { Trans } from '@lingui/macro';
import assignIn from 'lodash/assignIn';
import { findGDJS } from '../../GameEngineFinder/BrowserS3GDJSFinder';
import BrowserFileSystem from './BrowserFileSystem';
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
import RaisedButton from '../../UI/RaisedButton';
import { Column, Line } from '../../UI/Grid';
import {
  BlobDownloadUrlHolder,
  openBlobDownloadUrl,
} from '../../Utils/BlobDownloadUrlHolder';
import {
  ExplanationHeader,
  DoneFooter,
  ExportFlow,
  WasmCoreExportOption,
} from '../GenericExporters/HTML5Export';
import { buildOfflineGameHtml } from '../OfflineHtmlExport/OfflineHtmlExport';
import { applyWasmCoreOption } from '../WasmCoreExportOption';

const gd: libGDevelop = global.gd;

type ExportState = {|
  disableWasmCore: boolean,
|};

type PreparedExporter = {|
  exporter: gdjsExporter,
  abstractFileSystem: BrowserFileSystem,
  outputDir: string,
|};

type ExportOutput = {|
  textFiles: Array<TextFileDescriptor>,
  urlFiles: Array<UrlFileDescriptor>,
|};

type ResourcesDownloadOutput = {|
  textFiles: Array<TextFileDescriptor>,
  blobFiles: Array<BlobFileDescriptor>,
|};

type CompressionOutput = {|
  archive: Blob,
  // A single self-contained HTML file, only containing the game: it can be
  // opened directly from a device storage or a file:// URL, without a server.
  offlineHtmlFile: Blob | null,
|};

const exportPipelineName = 'browser-html5';

export const browserHTML5ExportPipeline: ExportPipeline<
  ExportState,
  PreparedExporter,
  ExportOutput,
  ResourcesDownloadOutput,
  CompressionOutput
> = {
  name: exportPipelineName,

  getInitialExportState: () => ({
    disableWasmCore: false,
  }),

  canLaunchBuild: () => true,

  isNavigationDisabled: () => false,

  renderHeader: ({ exportState, updateExportState, isExporting, exportStep }) =>
    exportStep !== 'done' ? (
      <Column noMargin expand>
        <Line>
          <ExplanationHeader />
        </Line>
        <WasmCoreExportOption
          disableWasmCore={exportState.disableWasmCore}
          onChange={disableWasmCore =>
            updateExportState(state => ({ ...state, disableWasmCore }))
          }
          disabled={isExporting}
        />
      </Column>
    ) : null,

  renderExportFlow: (props: ExportFlowProps) => (
    <ExportFlow {...props} exportPipelineName={exportPipelineName} />
  ),

  prepareExporter: (
    context: ExportPipelineContext<ExportState>
  ): Promise<PreparedExporter> => {
    return findGDJS('web').then(({ gdjsRoot, filesContent }) => {
      console.info('GDJS found in ', gdjsRoot);

      const outputDir = '/export/';
      const abstractFileSystem = new BrowserFileSystem({
        textFiles: filesContent,
      });
      // TODO: Memory leak? Check for other exporters too.
      const fileSystem = assignIn(
        new gd.AbstractFileSystemJS(),
        abstractFileSystem
      );
      const exporter = new gd.Exporter(fileSystem, gdjsRoot);

      return {
        exporter,
        outputDir,
        abstractFileSystem,
      };
    });
  },

  launchExport: (
    context: ExportPipelineContext<ExportState>,
    { exporter, outputDir, abstractFileSystem }: PreparedExporter,
    fallbackAuthor: ?{ id: string, username: string }
  ): Promise<ExportOutput> => {
    const { project } = context;
    const exportOptions = new gd.ExportOptions(project, outputDir);
    if (fallbackAuthor) {
      exportOptions.setFallbackAuthor(
        fallbackAuthor.id,
        fallbackAuthor.username
      );
    }
    exporter.exportWholePixiProject(exportOptions);
    exportOptions.delete();
    exporter.delete();

    // The WASM core option is written in the index.html of the export (and so
    // also ends up in the single-file offline version built from it).
    const textFiles = abstractFileSystem
      .getAllTextFilesIn(outputDir)
      .map(file =>
        /index\.html$/i.test(file.filePath)
          ? {
              ...file,
              text: applyWasmCoreOption(
                file.text,
                context.exportState.disableWasmCore
              ),
            }
          : file
      );

    return Promise.resolve({
      textFiles,
      urlFiles: abstractFileSystem.getAllUrlFilesIn(outputDir),
    });
  },

  launchResourcesDownload: (
    context: ExportPipelineContext<ExportState>,
    { textFiles, urlFiles }: ExportOutput
  ): Promise<ResourcesDownloadOutput> => {
    return downloadUrlFilesToBlobFiles({
      urlFiles,
      onProgress: context.updateStepProgress,
    }).then(blobFiles => ({
      blobFiles,
      textFiles,
    }));
  },

  launchCompression: async (
    context: ExportPipelineContext<ExportState>,
    { textFiles, blobFiles }: ResourcesDownloadOutput
  ): Promise<CompressionOutput> => {
    const textFilesToArchive = [...textFiles];
    let offlineHtmlFile = null;

    // Add a self-contained version of the game: the runtime, the game data and
    // all the resources embedded in a single HTML file. It can be opened
    // directly from a device storage (or a file:// URL), without a server and
    // without any connection - unlike the folder version, which must be hosted.
    try {
      const { html, warnings } = await buildOfflineGameHtml({
        textFiles,
        blobFiles,
        onProgress: (progress, message) =>
          context.updateStepProgress(progress, message),
      });
      if (warnings.length) {
        console.warn(
          'Some files could not be embedded in the offline game file:',
          warnings
        );
      }
      const indexHtmlFile = textFiles.find(file =>
        file.filePath.endsWith('index.html')
      );
      const directory = indexHtmlFile
        ? indexHtmlFile.filePath.replace(/index\.html$/, '')
        : '/export/';
      textFilesToArchive.push({
        filePath: `${directory}index-offline.html`,
        text: html,
      });
      offlineHtmlFile = new Blob([html], { type: 'text/html' });
    } catch (error) {
      console.warn('Unable to build the offline game file:', error);
    }

    const archive = await archiveFiles({
      blobFiles,
      textFiles: textFilesToArchive,
      basePath: '/export/',
      onProgress: context.updateStepProgress,
    });

    return { archive, offlineHtmlFile };
  },

  renderDoneFooter: ({ compressionOutput, exportState }) => {
    const { archive, offlineHtmlFile } = compressionOutput;

    return (
      <DoneFooter
        offlineFileIncluded={!!offlineHtmlFile}
        renderGameButton={() => (
          <BlobDownloadUrlHolder blob={archive}>
            {blobDownloadUrl => (
              <RaisedButton
                primary
                onClick={() => openBlobDownloadUrl(blobDownloadUrl, 'game.zip')}
                label={<Trans>Download the exported game</Trans>}
              />
            )}
          </BlobDownloadUrlHolder>
        )}
        renderOfflineFileButton={
          offlineHtmlFile
            ? () => (
                <BlobDownloadUrlHolder blob={offlineHtmlFile}>
                  {blobDownloadUrl => (
                    <RaisedButton
                      onClick={() =>
                        openBlobDownloadUrl(
                          blobDownloadUrl,
                          'index-offline.html'
                        )
                      }
                      label={
                        <Trans>
                          Download only the single HTML file (no server needed)
                        </Trans>
                      }
                    />
                  )}
                </BlobDownloadUrlHolder>
              )
            : undefined
        }
      />
    );
  },
};
