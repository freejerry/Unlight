# Lets a test put any CPU deck on a Quest land, so enemies that only stand on later lands or in bosses' rooms can be
# fought from a Quest's first land. run.py --quest-enemy loads it into every service; nothing in app/server changes.
#
# QUEST_ENEMY_FILE names a text file read on every land entry. Each line is "AVATAR_ID CPU_CARD_DATA_ID". When the
# entering avatar is listed and the land holds an enemy, Avatar#get_land_enemy returns the listed CpuCardData ID
# instead. Lands without an enemy stay empty.
module QuestEnemyProbe
  def get_land_enemy(id, next_no)
    enemy = super
    path = ENV['QUEST_ENEMY_FILE']
    return enemy unless enemy.to_i != 0 && path && File.file?(path)

    File.readlines(path).each do |line|
      avatar_id, cpu_id = line.split.map { |value| Integer(value, 10) }
      return cpu_id if avatar_id == self.id && cpu_id
    end
    enemy
  end
end

class << EM
  alias_method :start_server_without_quest_enemy, :start_server

  # The services define their models before they listen.
  def start_server(*args, &block)
    Unlight::Avatar.prepend(QuestEnemyProbe) unless Unlight::Avatar < QuestEnemyProbe
    start_server_without_quest_enemy(*args, &block)
  end
end
