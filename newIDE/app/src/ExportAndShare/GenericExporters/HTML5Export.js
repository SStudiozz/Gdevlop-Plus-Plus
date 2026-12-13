// @flow
import { Trans } from '@lingui/macro';
import * as React from 'react';
import Text from '../../UI/Text';
import { getHelpLink } from '../../Utils/HelpLink';
import Window from '../../Utils/Window';
import FlatButton from '../../UI/FlatButton';
import { Column, Line, Spacer } from '../../UI/Grid';
import ItchIo from '../../UI/CustomSvgIcons/ItchIo';
import GameJolt from '../../UI/CustomSvgIcons/GameJolt';
import Poki from '../../UI/CustomSvgIcons/Poki';
import CrazyGames from '../../UI/CustomSvgIcons/CrazyGames';
import NewsGround from '../../UI/CustomSvgIcons/NewsGround';
import { useResponsiveWindowSize } from '../../UI/Responsive/ResponsiveWindowMeasurer';
import { ColumnStackLayout, LineStackLayout } from '../../UI/Layout';
import Check from '../../UI/CustomSvgIcons/Check';
import Help from '../../UI/CustomSvgIcons/Help';
import RaisedButton from '../../UI/RaisedButton';
import Checkbox from '../../UI/Checkbox';
import { type ExportFlowProps } from '../ExportPipeline.flow';

const getIconStyle = ({ isMobile }: {| isMobile: boolean |}) => {
  return {
    height: isMobile ? 30 : 48,
    width: isMobile ? 30 : 48,
    margin: 10,
  };
};

export const ExplanationHeader = (): React.Node => {
  const { isMobile } = useResponsiveWindowSize();
  const iconStyle = getIconStyle({ isMobile });
  return (
    <Column noMargin>
      <Line>
        <Text align="center">
          <Trans>
            This will export your game to a folder. You can then upload it on a
            website/game hosting service and share it on marketplaces and gaming
            portals like CrazyGames, Poki, Game Jolt, itch.io, Newgrounds...
          </Trans>
        </Text>
      </Line>
      <Line justifyContent="center">
        <ItchIo color="secondary" style={iconStyle} />
        <GameJolt color="secondary" style={iconStyle} />
        <Poki color="secondary" style={iconStyle} />
        <CrazyGames color="secondary" style={iconStyle} />
        <NewsGround color="secondary" style={iconStyle} />
      </Line>
    </Column>
  );
};

/**
 * Option to export the game without the Rust/WebAssembly core of the runtime:
 * the exported game then uses only the JavaScript implementations of the
 * collision and raycast code.
 */
export const WasmCoreExportOption = ({
  disableWasmCore,
  onChange,
  disabled,
}: {|
  disableWasmCore: boolean,
  onChange: (disableWasmCore: boolean) => void,
  disabled: boolean,
|}): React.Node => (
  <Line>
    <Checkbox
      label={<Trans>Do not use the WASM core (JavaScript only)</Trans>}
      checked={disableWasmCore}
      onCheck={(e, checked) => onChange(checked)}
      disabled={disabled}
      tooltipOrHelperText={
        <Trans>
          The WASM core runs the most expensive collisions and raycasts in a
          small Rust/WebAssembly module, which makes them faster. Check this to
          export a game that only uses the JavaScript code: useful to compare
          both, or if the game misbehaves on a device.
        </Trans>
      }
    />
  </Line>
);

type HTML5ExportFlowProps = {|
  ...ExportFlowProps,
  exportPipelineName: string,
|};

export const ExportFlow = ({
  disabled,
  launchExport,
  isExporting,
  exportPipelineName,
  exportStep,
}: HTML5ExportFlowProps): React.Node | null =>
  exportStep !== 'done' ? (
    <Line justifyContent="center">
      <RaisedButton
        label={
          !isExporting ? (
            <Trans>Export as a HTML5 game</Trans>
          ) : (
            <Trans>Exporting...</Trans>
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
  renderOfflineFileButton,
  offlineFileIncluded,
}: {|
  renderGameButton: () => React.Node,
  renderOfflineFileButton?: () => React.Node,
  offlineFileIncluded?: boolean,
|}): React.Node => {
  const openLearnMore = () => {
    Window.openExternalURL(
      getHelpLink(
        '/publishing/html5_game_in_a_local_folder/#3rd-party-hosting-sites'
      )
    );
  };

  return (
    <Column noMargin alignItems="center">
      <LineStackLayout noMargin justifyContent="center" alignItems="center">
        <Check fontSize="small" />
        <Text>
          <Trans>Done!</Trans>
        </Text>
      </LineStackLayout>
      <Text>
        {offlineFileIncluded ? (
          <Trans>
            Your game is ready. Open the single HTML file directly, or download
            the exported game.
          </Trans>
        ) : (
          <Trans>
            Your game is ready to download.
          </Trans>
        )}
      </Text>
      <Spacer />
      <ColumnStackLayout justifyContent="center">
        <Line justifyContent="center">{renderGameButton()}</Line>
        {renderOfflineFileButton && (
          <Line justifyContent="center">{renderOfflineFileButton()}</Line>
        )}
        <FlatButton
          label={<Trans>Learn more about publishing to platforms</Trans>}
          primary
          onClick={openLearnMore}
          leftIcon={<Help />}
        />
      </ColumnStackLayout>
    </Column>
  );
};

export const html5Exporter = {
  key: 'webexport',
  tabName: (<Trans>Web</Trans>: React.Node),
  name: (<Trans>HTML5</Trans>: React.Node),
  helpPage: '/publishing/html5_game_in_a_local_folder',
};
