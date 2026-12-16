import { render } from 'preact';
import { App } from './ui/app';
import { createDataLayer } from './data';
import { registerServiceWorker } from './pwa/register-sw';
import './ui/styles.css';

const root = document.getElementById('app');
if (!root) throw new Error('Elemento #app não encontrado');

const data = createDataLayer();
let applyUpdate: (() => Promise<void>) | undefined;

function draw(): void {
  if (!root) return;
  render(
    <App
      data={data}
      updateAvailable={applyUpdate !== undefined}
      onApplyUpdate={() => {
        void applyUpdate?.();
      }}
    />,
    root,
  );
}

draw();

// A nova versão só é ativada quando a pessoa toca em "Atualizar" (H1).
registerServiceWorker((apply) => {
  applyUpdate = apply;
  draw();
});
