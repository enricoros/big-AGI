import type { IModelVendor } from '../IModelVendor';
import type { OpenAIAccessSchema } from '../../server/openai/openai.access';

import { ModelVendorOpenAI } from '../openai/openai.vendor';


export interface DNeuroRoutersServiceSettings {
  neuroroutersKey: string;
  neuroroutersHost: string;
  csf?: boolean;
}

export const ModelVendorNeuroRouters: IModelVendor<DNeuroRoutersServiceSettings, OpenAIAccessSchema> = {
  id: 'neurorouters',
  name: 'NeuroRouters',
  displayRank: 41,
  displayGroup: 'cloud',
  location: 'cloud',
  instanceLimit: 1,
  hasServerConfigKey: 'hasLlmNeuroRouters',

  /// client-side-fetch ///
  csfAvailable: _csfNeuroRoutersAvailable,

  // functions
  initializeSetup: () => ({
    neuroroutersKey: '',
    neuroroutersHost: '',
  }),
  validateSetup: (setup) => {
    return !!setup.neuroroutersHost || setup.neuroroutersKey?.length >= 10;
  },
  getTransportAccess: (partialSetup) => ({
    dialect: 'neurorouters',
    clientSideFetch: _csfNeuroRoutersAvailable(partialSetup) && !!partialSetup?.csf,
    oaiKey: partialSetup?.neuroroutersKey || '',
    oaiOrg: '',
    oaiHost: partialSetup?.neuroroutersHost || '',
  }),

  // OpenAI transport ('neurorouters' dialect in 'access')
  rpcUpdateModelsOrThrow: ModelVendorOpenAI.rpcUpdateModelsOrThrow,

};

function _csfNeuroRoutersAvailable(s?: Partial<DNeuroRoutersServiceSettings>) {
  return !!s?.neuroroutersKey;
}
