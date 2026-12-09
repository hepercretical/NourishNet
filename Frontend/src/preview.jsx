import { createRoot } from 'react-dom/client';
import LocalDemo from './components/LocalDemo/LocalDemo.jsx';
import './styles/global.css';

if (import.meta.env.DEV) createRoot(document.getElementById('root')).render(<LocalDemo />);
