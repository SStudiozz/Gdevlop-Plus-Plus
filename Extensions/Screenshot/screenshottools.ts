namespace gdjs {
  /** @category Other extensions > Screenshot */
  export namespace screenshot {
    const logger = new gdjs.Logger('Screenshot');

    /**
     * Save a screenshot of the game.
     * @param instanceContainer The container
     * @param savePath The path where to save the screenshot
     */
    export const takeScreenshot = function (
      instanceContainer: gdjs.RuntimeInstanceContainer,
      savePath: string
    ) {
      const fs = typeof require !== 'undefined' ? require('fs') : null;
      if (!fs) {
        return;
      }

      const gameRenderer = instanceContainer.getGame().getRenderer();
      const canvas = gameRenderer.getCanvas();
      if (!canvas) {
        logger.error(
          'Screenshot are not supported on rendering engines without canvas.'
        );
        return;
      }

      const saveCanvas = (screenshotCanvas: HTMLCanvasElement) => {
        const content = screenshotCanvas
          .toDataURL('image/png')
          .replace('data:image/png;base64,', '');
        if (savePath.toLowerCase().indexOf('.png') == -1) {
          savePath += '.png';
        }
        fs.writeFile(savePath, content, 'base64', (err) => {
          if (err) {
            logger.error('Unable to save the screenshot at path: ' + savePath);
          }
        });
      };

      // The drawing buffer is not kept between frames (it's faster): the
      // screenshot is read from the next frame drawn, when the canvas content
      // is still available.
      const requestScreenshot = (gameRenderer as any).requestScreenshot;
      if (typeof requestScreenshot === 'function') {
        requestScreenshot.call(gameRenderer, saveCanvas);
      } else {
        saveCanvas(canvas);
      }
    };
  }
}
