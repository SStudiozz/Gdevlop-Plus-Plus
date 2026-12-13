// @flow
import { Trans } from '@lingui/macro';
import * as React from 'react';
import Text from '../../UI/Text';
import { Column, Line } from '../../UI/Grid';
import { ColumnStackLayout, LineStackLayout } from '../../UI/Layout';
import Check from '../../UI/CustomSvgIcons/Check';
import Checkbox from '../../UI/Checkbox';
import RaisedButton from '../../UI/RaisedButton';
import { type ExportFlowProps } from '../ExportPipeline.flow';
import { ENGINE_CAPABILITIES } from '../BevyExport/BevyExtensionSupport';

export const ExplanationHeader = ({
  include32Bit,
  includeSource,
  hardwareAcceleration,
  fullscreen,
  convertSoundsToOgg,
  onChangeInclude32Bit,
  onChangeIncludeSource,
  onChangeHardwareAcceleration,
  onChangeFullscreen,
  onChangeConvertSoundsToOgg,
  disabled,
}: {|
  include32Bit: boolean,
  includeSource: boolean,
  hardwareAcceleration: boolean,
  fullscreen: boolean,
  convertSoundsToOgg: boolean,
  onChangeInclude32Bit: (include32Bit: boolean) => void,
  onChangeIncludeSource: (includeSource: boolean) => void,
  onChangeHardwareAcceleration: (hardwareAcceleration: boolean) => void,
  onChangeFullscreen: (fullscreen: boolean) => void,
  onChangeConvertSoundsToOgg: (convertSoundsToOgg: boolean) => void,
  disabled: boolean,
|}): React.Node => (
  <Column noMargin>
    <Text align="center">
      <Trans>
        This will export your game as an Android project that uses the Rust +
        Bevy engine for 3D games. The project already contains the compiled
        engine, so an APK can be built without installing Rust.
      </Trans>
    </Text>
    <Text align="center">
      <Trans>
        Every scene is exported with its 3D Box and 3D Model objects, its
        background color, its 3D lights, its camera, its sounds and its events.
        What the engine does not run is listed in EXPORT-REPORT.txt in the ZIP.
      </Trans>
    </Text>
    <Column noMargin>
      <Text align="center">
        <Trans>What the Rust engine runs:</Trans>
      </Text>
      {ENGINE_CAPABILITIES.map(capability => (
        <Text key={capability.title} align="center" noMargin>
          {`${capability.title}: ${capability.note}`}
        </Text>
      ))}
    </Column>
    <Line justifyContent="center">
      <Checkbox
        label={<Trans>Also include the 32-bit engine (armeabi-v7a)</Trans>}
        checked={include32Bit}
        onCheck={(event, checked) => onChangeInclude32Bit(checked)}
        disabled={disabled}
        tooltipOrHelperText={
          <Trans>
            Adds about 45 MB to the ZIP. Most phones only need the 64-bit engine
            (arm64-v8a).
          </Trans>
        }
      />
    </Line>
    <Line justifyContent="center">
      <Checkbox
        label={<Trans>Also make the Rust source project</Trans>}
        checked={includeSource}
        onCheck={(event, checked) => onChangeIncludeSource(checked)}
        disabled={disabled}
        tooltipOrHelperText={
          <Trans>
            A second ZIP holds the Rust code of the engine instead of the
            compiled engine. It needs Rust and the Android NDK to build.
          </Trans>
        }
      />
    </Line>
    <Line justifyContent="center">
      <Checkbox
        label={<Trans>Hardware acceleration</Trans>}
        checked={hardwareAcceleration}
        onCheck={(event, checked) => onChangeHardwareAcceleration(checked)}
        disabled={disabled}
        tooltipOrHelperText={
          <Trans>
            Lets Android use the GPU to draw the app. Keep it on unless a phone
            shows a broken screen.
          </Trans>
        }
      />
    </Line>
    <Line justifyContent="center">
      <Checkbox
        label={<Trans>Fullscreen</Trans>}
        checked={fullscreen}
        onCheck={(event, checked) => onChangeFullscreen(checked)}
        disabled={disabled}
        tooltipOrHelperText={
          <Trans>
            Hides the status bar and the navigation bar while the game runs.
          </Trans>
        }
      />
    </Line>
    <Line justifyContent="center">
      <Checkbox
        label={<Trans>Convert the sounds to OGG on this device</Trans>}
        checked={convertSoundsToOgg}
        onCheck={(event, checked) => onChangeConvertSoundsToOgg(checked)}
        disabled={disabled}
        tooltipOrHelperText={
          <Trans>
            The Rust engine plays OGG Vorbis and WAV. MP3 and M4A sounds are
            decoded and written as OGG here, without a server or ffmpeg. A
            sound that cannot be read keeps its file.
          </Trans>
        }
      />
    </Line>
  </Column>
);

type BevyExportFlowProps = {|
  ...ExportFlowProps,
  exportPipelineName: string,
|};

export const ExportFlow = ({
  disabled,
  launchExport,
  isExporting,
  exportStep,
  exportPipelineName,
}: BevyExportFlowProps): React.Node | null =>
  exportStep !== 'done' ? (
    <Line justifyContent="center">
      <RaisedButton
        label={
          !isExporting ? (
            <Trans>Package Android (Rust) project</Trans>
          ) : (
            <Trans>Packaging...</Trans>
          )
        }
        primary
        id={`launch-export-${exportPipelineName}-button`}
        onClick={launchExport}
        disabled={disabled || isExporting}
      />
    </Line>
  ) : null;

export const DoneFooter = ({
  renderGameButton,
  renderSourceButton,
  notes,
}: {|
  renderGameButton: () => React.Node,
  renderSourceButton?: ?() => React.Node,
  notes?: Array<string>,
|}): React.Node => (
  <Column noMargin alignItems="center">
    <LineStackLayout noMargin justifyContent="center" alignItems="center">
      <Check fontSize="small" />
      <Text>
        <Trans>Done!</Trans>
      </Text>
    </LineStackLayout>
    <ColumnStackLayout justifyContent="center">
      <Text align="center">
        <Trans>
          Unzip the file, then open the folder in Android Studio or run
          build-apk.sh to get an APK.
        </Trans>
      </Text>
      <Line justifyContent="center">{renderGameButton()}</Line>
      {renderSourceButton ? (
        <Line justifyContent="center">{renderSourceButton()}</Line>
      ) : null}
      {notes && notes.length > 0 ? (
        <Text align="center">
          {notes.map(note => (
            <div key={note}>{note}</div>
          ))}
        </Text>
      ) : null}
    </ColumnStackLayout>
  </Column>
);

export const bevyExporter = {
  key: 'bevyexport',
  tabName: (<Trans>Android (Rust)</Trans>: React.Node),
  name: (<Trans>Android (Rust + Bevy, 3D)</Trans>: React.Node),
  helpPage: '/publishing/android_and_ios_with_cordova',
};
