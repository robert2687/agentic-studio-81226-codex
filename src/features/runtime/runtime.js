import { request } from '../../app/AppProviders.js';

export const runtimeStatus=()=>request('studio/runtime');
