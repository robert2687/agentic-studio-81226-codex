const nodeTest=/(?:^|\/)[^/]+\.(?:test|spec)\.(?:[cm]?js|[cm]?ts)$/i;
const testDirectory=/(?:^|\/)(?:test|tests|__tests__)\/.+\.(?:[cm]?js|[cm]?ts)$/i;
const helpers=/(?:^|\/)(?:node_modules|fixtures|helpers|mocks|snapshots|__mocks__|__snapshots__)\//i;
const supportFile=/(?:^|\/)(?:setup|teardown|helper|helpers|index|config)\.[^.]+$/i;
export const categories={unit:'Unit',integration:'Integration',api:'API',e2e:'End-to-end',regression:'Regression',visual:'Visual regression'};
export const excludedInput=/(?:^|\/)(?:\.env(?:$|\.)|\.npmrc$|\.netrc$|\.git(?:\/|$)|\.ssh(?:\/|$)|node_modules\/|credentials\.json$|[^/]+\.(?:p12|pfx|key|pem|sqlite3?|db)(?:$|-))/i;
export function discoverTests(paths){
  return paths.filter(path=>!excludedInput.test(path)&&!helpers.test(path)&&
    (/\.(?:e2e|visual)\.json$/i.test(path)||nodeTest.test(path)||testDirectory.test(path)&&!supportFile.test(path)))
    .map(path=>{
      const labels=path.toLowerCase().split(/[.\/_-]/);
      const runner=/\.(?:e2e|visual)\.json$/i.test(path)?'browser':'node';
      const category=labels.includes('visual')?'visual':labels.includes('e2e')||labels.includes('browser')?'e2e':
        labels.includes('regression')?'regression':labels.includes('api')?'api':labels.includes('integration')?'integration':'unit';
      return {path,category,runner};
    }).sort((a,b)=>a.path.localeCompare(b.path));
}
export const browserTest=path=>/\.(?:e2e|visual)\.json$/i.test(path);
