import { createRoot } from 'react-dom/client';
import { Google } from './components/google';
import './style.css';

console.log('[ApiBeam] Google AI Mode content script loaded');

const div = document.createElement('div');
div.id = '__root_google';
document.body.appendChild(div);

const rootContainer = document.querySelector('#__root_google');
if (!rootContainer) throw new Error("Can't find Google AI Mode root element");
const root = createRoot(rootContainer);
root.render(<Google />);