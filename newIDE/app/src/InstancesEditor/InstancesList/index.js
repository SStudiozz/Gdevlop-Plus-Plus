// @flow
import { t, Trans } from '@lingui/macro';
import React, { Component } from 'react';
import {
  AutoSizer,
  Table as RVTable,
  Column as RVColumn,
  SortDirection,
} from 'react-virtualized';
import IconButton from '../../UI/IconButton';
import KeyboardShortcuts from '../../UI/KeyboardShortcuts';
import CompactSearchBar from '../../UI/CompactSearchBar';
import RemoveCircle from '../../UI/CustomSvgIcons/RemoveCircle';
import Lock from '../../UI/CustomSvgIcons/Lock';
import LockOpen from '../../UI/CustomSvgIcons/LockOpen';
import Visibility from '../../UI/CustomSvgIcons/Visibility';
import VisibilityOff from '../../UI/CustomSvgIcons/VisibilityOff';
import RotateZ from '../../UI/CustomSvgIcons/RotateZ';
import Layers from '../../UI/CustomSvgIcons/Layers';
import SortArrowUp from '../../UI/CustomSvgIcons/SortArrowUp';
import SortArrowDown from '../../UI/CustomSvgIcons/SortArrowDown';
import { toFixedWithoutTrailingZeros } from '../../Utils/Mathematics';
import ErrorBoundary from '../../UI/ErrorBoundary';
import useForceUpdate from '../../Utils/UseForceUpdate';
import { Column, Line } from '../../UI/Grid';
const gd = global.gd;

const minimumWidths = {
  table: 400,
  objectName: 80,
  icon: 40,
  numberProperty: 40,
  layerName: 50,
};

type RenderedRowInfo = {
  instance: gdInitialInstance,
  name: string,
  locked: boolean,
  hidden: boolean,
  // Numbers are kept as numbers: formatting them into strings is only done for
  // the rows actually displayed by the virtualized table (see _rowGetter).
  x: number,
  y: number,
  angle: number,
  layer: string,
  zOrder: number,
};

type DisplayedRowInfo = {
  instance: gdInitialInstance,
  name: string,
  locked: boolean,
  hidden: boolean,
  x: string,
  y: string,
  angle: string,
  layer: string,
  zOrder: string,
};

const styles = {
  container: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'stretch',
    minWidth: 0,
    // Search-bar band: matches the column-header band, kept distinct from the
    // alternating row colors so it stays stable when the rows change.
    backgroundColor: 'var(--table-header-background-color)',
  },
  tableContainer: {
    flex: 1,
    overflowX: 'auto',
    overflowY: 'hidden',
    backgroundColor: 'var(--table-header-background-color)',
  },
};

const compareStrings = (x: string, y: string, direction: number): number => {
  x = x.toLowerCase();
  y = y.toLowerCase();

  if (x < y) return direction * 1;
  if (x > y) return direction * -1;
  return 0;
};

const renderSortableHeader = ({
  dataKey,
  label,
  sortBy,
  sortDirection,
}: {
  dataKey: string,
  label: React.Node,
  sortBy: string,
  sortDirection: string,
}) => {
  const isActive = dataKey === sortBy;
  return (
    <span
      style={{
        color: isActive
          ? 'var(--theme-text-default-color)'
          : 'var(--table-text-color-header)',
        display: 'flex',
        alignItems: 'center',
        gap: 4,
      }}
    >
      {label}
      {isActive &&
        (sortDirection === 'ASC' ? (
          <SortArrowUp style={{ width: 12, height: 12, display: 'block' }} />
        ) : (
          <SortArrowDown style={{ width: 12, height: 12, display: 'block' }} />
        ))}
    </span>
  );
};

export type InstancesListInterface = {|
  forceUpdate: () => void,
|};

type State = {|
  searchText: string,
  sortBy: string,
  // $FlowFixMe[value-as-type]
  sortDirection: SortDirection,
|};

type Props = {|
  instances: gdInitialInstancesContainer,
  selectedInstances: Array<gdInitialInstance>,
  onSelectInstances: (Array<gdInitialInstance>, boolean) => void,
  onInstancesModified: (Array<gdInitialInstance>) => void,
|};

class InstancesList extends Component<Props, State> {
  state: State = {
    searchText: '',
    sortBy: 'zOrder',
    sortDirection: SortDirection.DESC,
  };
  renderedRows: Array<RenderedRowInfo> = [];
  // Lower-cased search text, computed once per render instead of once per
  // instance in the functor below.
  _normalizedSearchText: string = '';
  instanceRowRenderer: ?typeof gd.InitialInstanceJSFunctor;
  table: ?typeof RVTable;
  _keyboardShortcuts: KeyboardShortcuts = new KeyboardShortcuts({
    isActive: () => false,
    shortcutCallbacks: {},
  });

  // This should be updated, see https://reactjs.org/blog/2018/03/27/update-on-async-rendering.html.
  UNSAFE_componentWillMount() {
    // Functor used to display an instance row
    this.instanceRowRenderer = new gd.InitialInstanceJSFunctor();
    this.instanceRowRenderer.invoke = instancePtr => {
      const normalizedSearchText = this._normalizedSearchText;
      const instance = gd.wrapPointer(instancePtr, gd.InitialInstance);

      const name: string = instance.getObjectName();
      if (
        !normalizedSearchText ||
        name.toLowerCase().indexOf(normalizedSearchText) !== -1
      ) {
        this.renderedRows.push({
          instance,
          name,
          locked: instance.isLocked(),
          hidden: instance.isHidden(),
          x: instance.getX(),
          y: instance.getY(),
          angle: instance.getAngle(),
          layer: instance.getLayer(),
          zOrder: instance.getZOrder(),
        });
      }
    };
  }

  componentWillUnmount() {
    if (this.instanceRowRenderer) this.instanceRowRenderer.delete();
  }

  _onRowClick = ({ index }: {| index: number |}) => {
    if (!this.renderedRows[index]) return;

    this.props.onSelectInstances(
      [this.renderedRows[index].instance],
      this._keyboardShortcuts.shouldMultiSelect()
    );
  };

  _rowGetter = ({ index }: {| index: number |}): DisplayedRowInfo => {
    const row = this.renderedRows[index];

    // Format only the rows displayed by the virtualized table: doing it for
    // every instance of the scene on each render was generating thousands of
    // string allocations for big scenes (and on each search bar keystroke).
    return {
      ...row,
      x: toFixedWithoutTrailingZeros(row.x, 2),
      y: toFixedWithoutTrailingZeros(row.y, 2),
      angle: toFixedWithoutTrailingZeros(row.angle, 2),
      zOrder: String(row.zOrder),
    };
  };

  _rowClassName = ({ index }: {| index: number |}): string => {
    if (index < 0) {
      return 'tableHeaderRow';
    } else {
      const row = this.renderedRows[index];
      if (row && this.props.selectedInstances.indexOf(row.instance) !== -1)
        return 'tableSelectedRow';

      return index % 2 === 0 ? 'tableEvenRow' : 'tableOddRow';
    }
  };

  _renderVisibilityCell = ({
    rowData: { instance },
  }: {
    rowData: RenderedRowInfo,
  }): React.Node => {
    return (
      <IconButton
        size="small"
        tooltip={
          instance.isHidden()
            ? t`Hidden when the scene starts`
            : t`Visible when the scene starts`
        }
        onClick={() => {
          instance.setHidden(!instance.isHidden());
          this.props.onInstancesModified([instance]);
        }}
      >
        {instance.isHidden() ? <VisibilityOff /> : <Visibility />}
      </IconButton>
    );
  };

  _renderLockCell = ({
    rowData: { instance },
  }: {
    rowData: RenderedRowInfo,
  }): React.Node => {
    return (
      <IconButton
        size="small"
        onClick={() => {
          if (instance.isSealed()) {
            instance.setSealed(false);
            instance.setLocked(false);
          } else if (instance.isLocked()) {
            instance.setSealed(true);
          } else {
            instance.setLocked(true);
          }
          this.props.onInstancesModified([instance]);
        }}
      >
        {instance.isLocked() && instance.isSealed() ? (
          <RemoveCircle />
        ) : instance.isLocked() ? (
          <Lock />
        ) : (
          <LockOpen />
        )}
      </IconButton>
    );
  };

  _selectFirstInstance = () => {
    if (this.renderedRows.length) {
      this.props.onSelectInstances([this.renderedRows[0].instance], false);
    }
  };

  _sort = ({
    sortBy,
    sortDirection,
  }: {
    sortBy: string,
    // $FlowFixMe[value-as-type]
    sortDirection: SortDirection,
  }) => {
    this.setState({ sortBy, sortDirection });
  };

  _orderRenderedRows = () => {
    const { sortBy, sortDirection } = this.state;
    const direction = sortDirection === SortDirection.ASC ? 1 : -1;

    this.renderedRows.sort(
      (a: RenderedRowInfo, b: RenderedRowInfo): number => {
        switch (sortBy) {
          case 'name':
            return compareStrings(a.name, b.name, direction);
          case 'x':
            return direction * (a.x - b.x);
          case 'y':
            return direction * (a.y - b.y);
          case 'angle':
            return direction * (a.angle - b.angle);
          case 'layer':
            return compareStrings(a.layer, b.layer, direction);
          case 'locked':
            return direction * (Number(a.locked) - Number(b.locked));
          case 'zOrder':
            return direction * (a.zOrder - b.zOrder);

          default:
            return 0;
        }
      }
    );
  };

  render(): React.Node {
    const { searchText, sortBy, sortDirection } = this.state;
    const { instances } = this.props;

    if (!this.instanceRowRenderer) return null;

    this._normalizedSearchText = searchText.toLowerCase();
    this.renderedRows.length = 0;
    instances.iterateOverInstances(this.instanceRowRenderer);
    this._orderRenderedRows();

    // Force RVTable component to be mounted again if instances
    // has been changed. Avoid accessing to invalid objects that could
    // crash the app.
    const tableKey = instances.ptr;

    return (
      <div style={styles.container}>
        <Line>
          <Column expand noOverflowParent>
            <CompactSearchBar
              value={searchText}
              onChange={searchText =>
                this.setState({
                  searchText,
                })
              }
              onRequestSearch={this._selectFirstInstance}
              placeholder={t`Search instances`}
            />
          </Column>
        </Line>
        <div
          style={styles.tableContainer}
          onKeyDown={this._keyboardShortcuts.onKeyDown}
          onKeyUp={this._keyboardShortcuts.onKeyUp}
        >
          <AutoSizer>
            {({ height, width }) => (
              <RVTable
                ref={table => (this.table = table)}
                key={tableKey}
                headerHeight={30}
                height={height}
                className={`gd-table`}
                headerClassName={'tableHeaderColumn'}
                headerStyle={{
                  backgroundColor: 'var(--table-header-background-color)',
                }}
                rowCount={this.renderedRows.length}
                rowGetter={this._rowGetter}
                rowHeight={32}
                onRowClick={this._onRowClick}
                rowClassName={this._rowClassName}
                sort={this._sort}
                sortBy={sortBy}
                sortDirection={sortDirection}
                width={Math.max(width, minimumWidths.table)}
              >
                <RVColumn
                  label={<Trans>Object name</Trans>}
                  dataKey="name"
                  width={Math.max(width * 0.35, minimumWidths.objectName)}
                  className={'tableColumn'}
                  headerRenderer={renderSortableHeader}
                />
                <RVColumn
                  label={<Trans>X</Trans>}
                  dataKey="x"
                  width={Math.max(width * 0.1, minimumWidths.numberProperty)}
                  className={'tableColumn tableColumnSecondary'}
                  headerRenderer={renderSortableHeader}
                />
                <RVColumn
                  label={<Trans>Y</Trans>}
                  dataKey="y"
                  width={Math.max(width * 0.1, minimumWidths.numberProperty)}
                  className={'tableColumn tableColumnSecondary'}
                  headerRenderer={renderSortableHeader}
                />
                <RVColumn
                  label={<Trans>Z</Trans>}
                  dataKey="zOrder"
                  width={Math.max(width * 0.1, minimumWidths.numberProperty)}
                  className={'tableColumn tableColumnSecondary'}
                  headerRenderer={renderSortableHeader}
                />
                <RVColumn
                  label={
                    <RotateZ
                      titleAccess="Rotation (Z)"
                      style={{ width: 18, height: 18, display: 'block' }}
                    />
                  }
                  dataKey="angle"
                  width={Math.max(width * 0.1, minimumWidths.numberProperty)}
                  className={'tableColumn tableColumnSecondary'}
                  headerRenderer={renderSortableHeader}
                />
                <RVColumn
                  label={
                    <Layers
                      titleAccess="Layer"
                      style={{ width: 18, height: 18, display: 'block' }}
                    />
                  }
                  dataKey="layer"
                  width={Math.max(width * 0.2, minimumWidths.layerName)}
                  className={'tableColumn tableColumnSecondary'}
                  headerRenderer={renderSortableHeader}
                />
                <RVColumn
                  label=""
                  dataKey="hidden"
                  width={Math.max(width * 0.05, minimumWidths.numberProperty)}
                  className={'tableColumn'}
                  cellRenderer={this._renderVisibilityCell}
                />
                <RVColumn
                  label=""
                  dataKey="locked"
                  width={Math.max(width * 0.05, minimumWidths.numberProperty)}
                  className={'tableColumn'}
                  cellRenderer={this._renderLockCell}
                />
              </RVTable>
            )}
          </AutoSizer>
        </div>
      </div>
    );
  }
}

const InstancesListWithErrorBoundary: React.ComponentType<{
  ...Props,
  +ref?: React.RefSetter<InstancesListInterface>,
}> = React.forwardRef<Props, InstancesListInterface>((props, ref) => {
  const forceUpdate = useForceUpdate();
  React.useImperativeHandle(ref, () => ({
    forceUpdate,
  }));

  return (
    <ErrorBoundary
      componentTitle={<Trans>Instances list</Trans>}
      scope="scene-editor-instances-list"
    >
      <InstancesList {...props} />
    </ErrorBoundary>
  );
});

export default InstancesListWithErrorBoundary;
