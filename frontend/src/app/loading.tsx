export default function AppLoading() {
  return (
    <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3 p-6">
      <div className="w-9 h-9 rounded-full border-3 border-muted border-t-brand animate-spin" />
      <p className="text-sm font-medium text-muted-foreground">กำลังโหลดข้อมูล...</p>
    </div>
  )
}
