import { render } from 'preact';
import { App } from './ui/app';
import { createDataLayer } from './data';
import './ui/styles.css';

const root = document.getElementById('app');
if (!root) throw new Error('Elemento #app não encontrado');

// SCAFFOLD: substituir em T-014 (chamar registerServiceWorker e ligar o aviso de nova versão)
render(<App data={createDataLayer()} />, root);
