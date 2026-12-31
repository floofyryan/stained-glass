import App from '../App'
import { useWindows } from '../store/windows'
import { SecondWindow } from './SecondWindow'

export const Root = () => (useWindows((s) => s.second) ? <SecondWindow /> : <App />)
