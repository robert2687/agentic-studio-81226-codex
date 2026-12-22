const number=new Intl.NumberFormat(undefined);
const currency=new Intl.NumberFormat(undefined,{style:'currency',currency:'USD',maximumFractionDigits:6});
export const count=value=>value==null?'Unavailable':number.format(value);
export const cost=value=>value==null?'Unavailable':currency.format(value);
