import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'

// Clerk とクラウドだけを置換し、IndexedDB、Worker、エディタ、同期、確認画面を通す。
test('旧端末の移行 → セッション切れ中の執筆 → 同じ段落の競合 → 両方残す → 別アカウント',async({page})=>{
 test.setTimeout(60000)
 let account=''
 let version=0
 const docs=new Map<string,string>()
 const hash=(body:string)=>createHash('sha256').update(body).digest('hex')
 const otherWrites:string[]=[]
 await page.addInitScript(()=>{
   localStorage.setItem('ns-onboarded','1')
   localStorage.setItem('ns-ui-guide-v1','1')
 })
 await page.route('**/src/ui/auth/auth-provider.tsx*',async route=>{
   const response=await route.fetch()
   const body=await response.text()
   const auth=JSON.stringify({status:'member',isSignedIn:true,userId:account,displayName:account})
   await route.fulfill({response,body:account?body.replace('value: GUEST_AUTH_STATE','value: {...GUEST_AUTH_STATE,...'+auth+',getToken:async()=>'+JSON.stringify(account)+'}'):body})
 })
 await page.route('**/api/**',async route=>{
   const req=route.request()
   const url=new URL(req.url())
   const id=url.searchParams.get('id')??''
   const other=req.headers().authorization==='Bearer B'
   const store=other?new Map<string,string>():docs
   if(url.pathname==='/api/sync/manifest')return route.fulfill({json:{works:[...store].map(([workId,json])=>({workId,docHash:hash(json),updatedAt:JSON.parse(json).updatedAt??1,syncedAt:version,docSize:json.length,trashedAt:0,deleted:0}))}})
   if(url.pathname==='/api/sync/version')return route.fulfill({json:{works:version,activity:0}})
   if(url.pathname==='/api/sync/work'){
     if(req.method()==='PUT'){
       const body=req.postData()??''
       if(other)otherWrites.push(body)
       store.set(id,body)
       return route.fulfill({json:{docHash:hash(body),syncedAt:++version}})
     }
     const body=store.get(id)
     if(body)return route.fulfill({body,headers:{'x-doc-hash':hash(body),'x-updated-at':String(JSON.parse(body).updatedAt),'x-trashed-at':'0'}})
   }
   return route.fulfill({status:404})
 })
 await page.goto('/')
 await page.getByRole('button',{name:'新しい作品'}).click()
 await page.getByLabel('作品タイトル').fill('星の物語')
 await page.getByRole('button',{name:'作成',exact:true}).click()
 await page.getByRole('button',{name:'「星の物語」を執筆'}).click()
 await page.getByRole('button',{name:'新しいエピソード',exact:true}).click()
 await page.getByLabel('話タイトル').fill('第一話')
 await page.getByRole('button',{name:'追加',exact:true}).click()
 const input=page.getByRole('textbox',{name:'本文'})
 await input.fill('共通の原稿')
 await expect(page.getByText('保存済み')).toBeVisible()
 account='A'
 await page.reload()
 const confirm=page.getByRole('button',{name:'このアカウントに引き継ぐ'})
 await expect(confirm).toBeVisible()
 expect(docs.size).toBe(0)
 await confirm.click()
 const uploaded=()=>[...docs].find(([,body])=>body.includes('共通の原稿'))
 await expect.poll(uploaded).toBeTruthy()
 const [id,original]=uploaded()!
 account=''
 await page.reload()
 await expect(page.getByText(/この端末だけに保存します/)).toBeVisible()
 const open=async()=>{
   await page.getByRole('button',{name:'マイライブラリ'}).click()
   await page.getByRole('button',{name:'「星の物語」を執筆'}).click()
 }
 await open()
 await expect(input).toHaveValue('共通の原稿')
 await input.fill('端末で書いた原稿')
 await expect(page.getByText('保存済み')).toBeVisible()
 expect(docs.get(id)).toBe(original)
 docs.set(id,original.replace('共通の原稿','クラウドで書いた原稿'))
 version++
 account='A'
 await page.reload()
 await page.getByRole('button',{name:'違いを確認'}).click()
 await expect(page.getByRole('dialog')).toContainText('端末で書いた原稿')
 await expect(page.getByRole('dialog')).toContainText('クラウドで書いた原稿')
 await page.getByRole('button',{name:'両方残す'}).click()
 await expect.poll(()=>[...docs.values()].filter(v=>v.includes('書いた原稿')).length).toBe(2)
 expect(docs.get(id)).toContain('クラウドで書いた原稿')
 account='B'
 await page.goto('/#/')
 await page.reload()
 await expect(page.getByRole('heading',{name:'マイライブラリ'})).toBeVisible()
 await expect(page.getByText('星の物語',{exact:true})).toHaveCount(0)
 expect(otherWrites.join('')).not.toContain('星の物語')
 account='A'
 await page.reload()
 await expect(page.getByRole('heading',{name:'星の物語',exact:true})).toBeVisible()
 await expect(page.getByRole('heading',{name:'星の物語（この端末の版）'})).toBeVisible()
})
