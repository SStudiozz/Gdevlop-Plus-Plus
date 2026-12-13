// @flow

import {
  signInWithEmailAndPassword,
  type Auth,
  GoogleAuthProvider,
  GithubAuthProvider,
  OAuthProvider,
  signInWithCredential,
} from 'firebase/auth';
import type { LoginProvider, FirebaseBasedLoginProvider } from '.';
import type { IdentityProvider } from '../Utils/GDevelopServices/Authentication';
import {
  setupAuthenticationWebSocket,
  terminateWebSocket,
} from '../Utils/GDevelopServices/Authorization';
import Window from '../Utils/Window';

const isDev = Window.isDev();

const authenticationPortalUrl = 'https://auth.gdevelop.io';

class BrowserLoginProvider
  implements LoginProvider, FirebaseBasedLoginProvider {
  // $FlowFixMe[value-as-type]
  auth: Auth;
  // $FlowFixMe[value-as-type]
  constructor(auth: Auth) {
    this.auth = auth;
  }

  async loginWithEmailAndPassword({
    email,
    password,
  }: {|
    email: string,
    password: string,
    // $FlowFixMe[missing-local-annot]
  |}) {
    try {
      await signInWithEmailAndPassword(this.auth, email, password);
      // The user is now stored in `this.auth`.
    } catch (error) {
      console.error('Error while login:', error);
      throw error;
    }
  }

  async loginOrSignupWithProvider({
    provider,
    signal,
  }: {|
    provider: IdentityProvider,
    signal?: AbortSignal,
  |}): any {
    if (signal && signal.aborted) {
      return Promise.reject(
        new Error('Login or Signup with provider already aborted.')
      );
    }
    const promise = new Promise((resolve, reject) => {
      // Listen for abort event on signal
      if (signal) {
        signal.addEventListener('abort', () => {
          terminateWebSocket();
          reject(new Error('Login or Signup with provider aborted.'));
        });
      }
      // Providers like Google refuse to sign in from an embedded WebView, even
      // with a browser-like user agent. On Android, the authorization page is
      // opened in the device browser instead: the app keeps listening on the
      // authentication WebSocket, which receives the token once the browser
      // finishes the sign in.
      const nativeBridge = (window: any).GDevelopNative;
      const canOpenInDeviceBrowser =
        !!nativeBridge && typeof nativeBridge.openExternalUrl === 'function';

      const width = 400;
      const height = 600;
      const left = window.screenX + window.innerWidth / 2 - width / 2;
      const top = window.screenY + window.innerHeight / 2 - height / 2;

      const authWindow = canOpenInDeviceBrowser
        ? null
        : window.open(
            'about:blank',
            null,
            `width=${width},height=${height},left=${left},top=${top}`
          );
      // Some hosts (like the Android application WebView) do not give the
      // opener access to the document of the window it just opened. The loading
      // screen is only cosmetic: the login can continue without it.
      try {
        if (authWindow) {
          authWindow.document.write(
            `<style>body { margin: 0; }</style><div style="height: 100vh; display: flex; justify-content: center; align-items: center; color: #F5F5F7; background-color: #25252E; font-family: 'Verdana', 'Fira Sans', 'Open Sans', 'Lucida Sans'; font-size: 20px">Loading</div>`
          );
        }
      } catch (error) {
        console.warn('Unable to write in the login window:', error);
      }
      setupAuthenticationWebSocket({
        onConnectionEstablished: connectionId => {
          if (signal && signal.aborted) return;
          const url = new URL(authenticationPortalUrl);
          url.searchParams.set('connection-id', connectionId);
          url.searchParams.set('provider', provider);
          url.searchParams.set('env', isDev ? 'dev' : 'live');

          if (canOpenInDeviceBrowser && nativeBridge) {
            // Open the provider page outside of the WebView, where Google and
            // the other providers accept to sign in.
            try {
              const result = nativeBridge.openExternalUrl(url.toString());
              if (result !== 'ok') {
                console.warn('Unable to open the sign in page:', result);
              }
            } catch (error) {
              console.warn('Unable to open the sign in page:', error);
            }
            return;
          }

          if (!authWindow) throw new Error('Popup could not be found.');
          try {
            authWindow.location = url.toString();
          } catch (error) {
            // The host may have taken over the window (Android application).
            console.warn('Unable to open the login window:', error);
          }
        },
        onTokenReceived: async ({
          provider,
          data,
        }: {|
          provider: 'apple' | 'google' | 'github',
          data: any,
        |}) => {
          if (signal && signal.aborted) return;
          try {
            const credential =
              provider === 'google'
                ? GoogleAuthProvider.credential(data.credential)
                : provider === 'github'
                ? GithubAuthProvider.credential(data.accessToken)
                : new OAuthProvider('apple.com').credential({
                    idToken: data.id_token,
                    // Typescript types declaration indicates the parameter `rawNonce` should be
                    // set but it only works with `nonce`.
                    nonce: data.raw_nonce,
                  });
            await signInWithCredential(this.auth, credential);
            try {
              if (authWindow) {
                authWindow.close();
              }
            } catch (error) {
              // The window can already be gone: the login itself succeeded.
              console.warn('Unable to close the login window:', error);
            }
            resolve();
            terminateWebSocket();
          } catch (error) {
            console.error(
              `An error occurred while logging in with ${provider} token:`,
              error
            );
            reject(error);
          }
        },
        onError: error => {
          if (signal && signal.aborted) return;
          terminateWebSocket();
          console.error(
            'An error occurred while setting up authentication web socket:',
            error
          );
          reject(
            new Error(
              'An error occurred while setting up authentication web socket.'
            )
          );
        },
        onTimeout: () => {
          if (signal && signal.aborted) return;
          terminateWebSocket();
          console.error('Connection to authorization websocket timed out.');
          reject(new Error('Connection to authorization websocket timed out.'));
        },
      });
    });
    return promise;
  }
}

export default BrowserLoginProvider;
