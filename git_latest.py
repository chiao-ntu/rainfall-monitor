"""排程開跑時先換成儲存庫最新版

GitHub 的排程拿到的是「觸發那一刻」的版本。前一輪還沒跑完就排隊的話，輪到時手上已經是舊版：
算出來的歷史會少一輪，存回時還會和前一輪的 data.json 衝突，整輪資料存不回去（2026-12-29 第 2486 次、12-30 第 2498 次）。
只在一輪的最開頭用：手上已經有結果（有改過、還沒提交的檔案）時一律不動，不然會把這一輪的成果清掉。
放在程式裡而不是排程設定檔（.github），是因為從網頁拖曳上傳時隱藏資料夾常常沒有跟著上去。"""
import os, subprocess, sys


def latest(run=subprocess.run, execv=os.execv):
    if os.environ.get('GITHUB_ACTIONS') != 'true' or os.environ.get('FORMOSA_LATEST'):
        return None
    os.environ['FORMOSA_LATEST'] = '1'
    git = lambda *a: run(['git', *a], capture_output=True, text=True, timeout=180)
    try:
        if (git('status', '--porcelain', '--untracked-files=no').stdout or '').strip():
            print('  手上有這一輪還沒存回的結果，不更新')      # 2026-12-31 起每小時的排程在這裡把 20 分鐘抓到的資料整批清掉：統計那一步又呼叫了一次
            return False
        ref = os.environ.get('GITHUB_REF_NAME') or 'main'
        if git('fetch', '-q', '--depth=1', 'origin', ref).returncode:
            print('  最新版確認略過：連不到儲存庫')
            return False
        a, b = git('rev-parse', 'HEAD').stdout.strip(), git('rev-parse', 'FETCH_HEAD').stdout.strip()
        if a == b or not b:
            return False
        if git('reset', '-q', '--hard', b).returncode:
            return False
    except Exception as e:
        print(f'  最新版確認略過：{type(e).__name__}')
        return False
    print(f'排隊期間儲存庫有更新：{a[:7]} → {b[:7]}，改用最新版重新開始')
    sys.stdout.flush()
    execv(sys.executable, [sys.executable, *sys.argv])
    return True
