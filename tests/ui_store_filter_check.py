"""Verify the store view and its bulk copy with synthetic orders."""

from datetime import date, timedelta
from pathlib import Path
import tempfile
import threading

from playwright.sync_api import expect, sync_playwright

from ui_search_check import app, workbook_bytes


def verify(url):
    (token_a, store_a), (token_b, store_b) = list(app.STORE_ALIASES.items())[:2]
    today = date.today()
    rows = [
        ('A-PASS', store_a, 1, 2),
        ('A-MANUAL', store_a, 2, 2),
        ('A-LATER', store_a, 1, 7),
        ('B-PASS', store_b, 1, 2),
        ('B-TODAY', store_b, 1, 0),
        ('B-LATE', store_b, 1, -1),
        ('NO-STORE', '', 1, None),
    ]
    erp = workbook_bytes([
        ['refrence_no_platform', 'platform_seller_id', 'buyer_id', 'sku1', 'warehouse_sku1', 'qty1', 'date_latest_ship'],
        *[[order_no, store, order_no, 'P', 'W', qty, today + timedelta(days=days) if days is not None else None]
          for order_no, store, qty, days in rows],
    ])
    inventory = workbook_bytes([
        ['platformsku', 'warehousesku', '圈买库存', '分销库存', '成本价', '当前分销优惠价'],
        ['P', 'W', 100, 100, 10, 10],
    ])
    mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, channel='chrome')
        context = browser.new_context(permissions=['clipboard-read', 'clipboard-write'], viewport={'width': 390, 'height': 900})
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(url, wait_until='networkidle')
        page.locator('#erp-file').set_input_files({'name': 'demo-orders.xlsx', 'mimeType': mime, 'buffer': erp})
        page.locator('#inventory-file').set_input_files([
            {'name': f'{token}-inventory.xlsx', 'mimeType': mime, 'buffer': inventory} for token in (token_a, token_b)
        ])
        page.locator('#audit-button').click()
        expect(page.locator('#kpi-total')).to_have_text('7')
        store_filter = page.locator('#store-filter')
        days_filter = page.locator('#ship-days-filter')
        copy_filtered = page.locator('#copy-filtered-store')
        expect(copy_filtered).to_have_text('复制筛选订单号')
        expect(copy_filtered).to_be_enabled()
        copy_filtered.click()
        assert page.evaluate('navigator.clipboard.readText()') == 'A-PASS A-MANUAL A-LATER B-PASS B-TODAY B-LATE NO-STORE'
        days_filter.select_option('0')
        expect(copy_filtered).to_be_enabled()
        copy_filtered.click()
        assert page.evaluate('navigator.clipboard.readText()') == 'B-TODAY'
        days_filter.select_option('')
        page.locator('#search-input').fill('B-PASS')
        store_filter.select_option(store_a)
        expect(page.locator('#result-view')).to_have_value('audit')
        expect(copy_filtered).to_be_visible()
        copy_filtered.click()
        assert page.evaluate('navigator.clipboard.readText()') == 'A-PASS A-MANUAL A-LATER'
        days_filter.select_option('2')
        copy_filtered.click()
        assert page.evaluate('navigator.clipboard.readText()') == 'A-PASS A-MANUAL'
        days_filter.select_option('overdue')
        expect(copy_filtered).to_be_disabled()
        days_filter.select_option('')
        store_filter.select_option(index=0)

        page.locator('#result-view').select_option('store')
        panels = page.locator('#store-results .store-group')
        expect(panels).to_have_count(3)
        expect(page.locator('#manual-list')).to_be_hidden()
        expect(page.locator('#pass-list')).to_be_hidden()
        store_filter.select_option(store_a)
        expect(panels).to_have_count(1)

        def verify_orders(expected):
            expect(panels.locator('.order-card .order-number')).to_have_text(expected)
            panels.locator('.store-copy').click()
            expect(page.locator('#toast')).to_contain_text(f'{len(expected)} 个订单号')
            assert page.evaluate('navigator.clipboard.readText()') == ' '.join(expected)

        verify_orders(['A-PASS', 'A-MANUAL', 'A-LATER'])
        days_filter.select_option('2')
        verify_orders(['A-PASS', 'A-MANUAL'])
        expect(panels.locator('.pass-card')).to_have_count(1)
        expect(panels.locator('.manual-card')).to_have_count(1)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        store_filter.select_option(store_b)
        verify_orders(['B-PASS'])
        days_filter.select_option('0')
        verify_orders(['B-TODAY'])
        days_filter.select_option('overdue')
        verify_orders(['B-LATE'])
        days_filter.select_option('unknown')
        expect(page.locator('#store-empty')).to_be_visible()
        expect(panels.locator('.store-copy')).to_have_count(0)
        store_filter.select_option(label='未知店铺')
        verify_orders(['NO-STORE'])

        page.locator('#result-view').select_option('audit')
        expect(page.locator('#store-results')).to_be_hidden()
        expect(page.locator('#search-input')).to_have_value('B-PASS')
        page.locator('#reset-button').click()
        expect(page.locator('#result-view')).to_have_value('audit')
        expect(days_filter).to_have_value('')
        expect(copy_filtered).to_be_disabled()
        assert not errors, errors
        browser.close()


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='audit-store-ui-') as temp:
        app.OUTPUT = Path(temp)
        with app.create_server(0) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                verify(f'http://127.0.0.1:{server.server_address[1]}')
            finally:
                server.shutdown()
                worker.join()
    print('PASS: store grouping, combined ship-day filters, both audit statuses and clipboard')
