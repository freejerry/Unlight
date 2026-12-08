require 'sequel'
DB = Sequel.sqlite
DB.create_table(:items){ primary_key :id; Integer :a; Integer :b }
class Item < Sequel::Model; end
p Sequel::VERSION, Item.require_modification, DB.dataset.provides_accurate_rows_matched?
i = Item.create(a: 1, b: 2)
p DB[:items].where(id: i.id).update(a: 1)  # unchanged value
i.a = 1; p [:same_val_changed_cols, i.changed_columns]
p [:save_changes_noop, (i.save_changes rescue $!)]
p [:save_unchanged_ok, (i.save rescue $!).class]
j = Item[i.id]; DB[:items].where(id: i.id).delete
p [:save_missing, (j.save rescue $!)]
j.a = 5; p [:save_changes_missing, (j.save_changes rescue $!)]
k = Item.new(a: 3); k.id = 99; # not new? new
p [:update_missing, (j.update(b: 7) rescue $!)]
p [:update_missing_same, (Item.load(id: 500, a: 1, b: 2).update(b: 2) rescue $!)]
p [:destroy_missing, (j.destroy rescue $!)]
p [:delete_missing, (j.delete rescue $!)]
p [:refresh_missing, (j.refresh rescue $!)]
p [:ds_update_missing, Item.where(id: 777).update(a: 1)]
p [:ds_delete_missing, Item.where(id: 777).delete]
# within transaction: does raise roll back previous writes?
m = Item.create(a: 10)
begin
  DB.transaction { m.update(a: 11); j.save }
rescue => e
  p [:txn, e.class, Item[m.id].a]
end
# save_changes after modified! with no changed cols
n = Item.create(a: 1); DB[:items].where(id: n.id).delete; n.modified!
p [:modified_bang, (n.save_changes rescue $!)]
