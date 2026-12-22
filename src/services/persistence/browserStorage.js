export const storage={
  read(key){try{return localStorage.getItem(key);}catch{return null;}},
  write(key,value){try{localStorage.setItem(key,value);return true;}catch{return false;}}
};
