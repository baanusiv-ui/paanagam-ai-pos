const {contextBridge,ipcRenderer}=require('electron');
const invoke=(op,x)=>ipcRenderer.invoke('terminal',op,x);
async function action(op,x){
 const reply=await invoke(op,x);if(!reply.ok)throw Error(reply.message);
 return reply.result;
}
contextBridge.exposeInMainWorld('paanagamTerminal',{
 switchMode:pin=>action('switch',{pin}),command:x=>invoke('command',x),status:()=>action('status'),login:x=>action('login',x),lock:()=>action('lock'),
 printers:()=>action('printers'),settings:x=>action('settings',x),backup:()=>action('backup'),
 print:(text,width)=>action('print',{text,width}),
 minimize:()=>action('minimize'),restore:()=>action('restore'),exit:()=>action('exit')
});
