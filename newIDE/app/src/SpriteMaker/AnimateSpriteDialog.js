// @flow
import * as React from 'react';
import { Trans } from '@lingui/macro';
import Dialog from '../UI/Dialog';
import FlatButton from '../UI/FlatButton';
import RaisedButton from '../UI/RaisedButton';
import { Column, Line } from '../UI/Grid';
import { ColumnStackLayout } from '../UI/Layout';
import Text from '../UI/Text';
import AlertMessage from '../UI/AlertMessage';

type Props = {|
  open: boolean,
  onClose: () => void,
  onAnimate: (imageDataUrl: string) => void,
|};

/**
 * Small dialog used from the asset bar to pick a custom PNG (or any image) and
 * animate it as a sprite, with the 2D Sprite Maker.
 */
export const AnimateSpriteDialog = ({
  open,
  onClose,
  onAnimate,
}: Props): React.Node => {
  const [imageDataUrl, setImageDataUrl] = React.useState<?string>(null);
  const [fileName, setFileName] = React.useState<string>('');
  const [error, setError] = React.useState<?string>(null);

  const onFileSelected = (event: SyntheticInputEvent<HTMLInputElement>) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Choose an image file (PNG, JPEG or WebP).');
      return;
    }
    setError(null);
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === 'string') setImageDataUrl(result);
      else setError('This image could not be read.');
    };
    reader.onerror = () => setError('This image could not be read.');
    reader.readAsDataURL(file);
  };

  return (
    <Dialog
      title={<Trans>Animation</Trans>}
      open={open}
      onRequestClose={onClose}
      actions={[
        <FlatButton
          key="cancel"
          label={<Trans>Cancel</Trans>}
          onClick={onClose}
        />,
        <RaisedButton
          key="animate"
          label={<Trans>Animate</Trans>}
          primary
          disabled={!imageDataUrl}
          onClick={() => {
            if (imageDataUrl) {
              onAnimate(imageDataUrl);
              setImageDataUrl(null);
              setFileName('');
              onClose();
            }
          }}
        />,
      ]}
    >
      <ColumnStackLayout expand noMargin>
        <Text>
          <Trans>
            Choose a custom image (for example a PNG of a character or an
            object): it will open in the Sprite Maker where you can cut it in
            parts, move its joints, create an animation and save it in the
            project.
          </Trans>
        </Text>
        <Column noMargin>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={onFileSelected}
          />
          {fileName && (
            <Text size="body-small" noMargin>
              {fileName}
            </Text>
          )}
        </Column>
        {imageDataUrl && (
          <Line noMargin justifyContent="center">
            <div
              style={{
                maxWidth: '100%',
                maxHeight: 180,
                overflow: 'hidden',
                background:
                  'repeating-conic-gradient(#2b2f36 0% 25%, #353a43 0% 50%) 50% / 16px 16px',
                borderRadius: 6,
                padding: 6,
              }}
            >
              <img
                src={imageDataUrl}
                alt={fileName || 'Selected image'}
                style={{ maxWidth: '100%', maxHeight: 168 }}
              />
            </div>
          </Line>
        )}
        {error && <AlertMessage kind="error">{error}</AlertMessage>}
      </ColumnStackLayout>
    </Dialog>
  );
};

export default AnimateSpriteDialog;
